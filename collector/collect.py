#!/usr/bin/env python3
"""Prints one JSON snapshot of every live Claude Code session and its subagents.

Read-only on the Claude config folder; makes no network request. Transcripts are read incrementally:
offsets and running totals live in ~/.cache/brutal-metrics-claude/state.json.
"""
import glob, json, os, re, sys, tempfile, time

VERSION = 2
HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "prices.json"), encoding="utf-8") as _f:
    PRICES = json.load(_f)
# An unfinished subagent whose transcript has been quiet this long was interrupted.
STALE_S = 15 * 60


# ---- price ---------------------------------------------------------------------------------------
def price_key(model, usage):
    prompt = sum(usage.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
    base = re.sub(r"-\d{8}$", "", re.sub(r"\[.*\]$", "", model or "?"))
    limit = PRICES["long_prompt"].get(base)
    key = base + ("@long" if limit and prompt > limit else "")
    return key + ("@fast" if usage.get("speed") == "fast" else "")


def cost_of(by):
    """(usd, is_estimated) of {key: [in, out, cache read, write 5m, write 1h, web searches]}."""
    usd, guessed = 0.0, False
    for key, row in by.items():
        fast = key.endswith("@fast")
        name = key[:-5] if fast else key
        price = PRICES["models"].get(name)
        if not price:
            family = next((v for k, v in PRICES["family"].items() if k in name), PRICES["family"]["sonnet"])
            price, guessed = PRICES["models"][family], guessed or any(row)
        usd += sum(n * p for n, p in zip(row, price)) / 1e6 * (PRICES["fast_multiplier"] if fast else 1)
        usd += row[5] * PRICES["web_search_usd"]
    return usd, guessed


def row_of(u):
    write, split = u.get("cache_creation_input_tokens") or 0, u.get("cache_creation") or {}
    h1 = split.get("ephemeral_1h_input_tokens") or 0
    return [u.get("input_tokens") or 0, u.get("output_tokens") or 0, u.get("cache_read_input_tokens") or 0,
            max(write - h1, 0), h1, (u.get("server_tool_use") or {}).get("web_search_requests") or 0]


# ---- transcript ----------------------------------------------------------------------------------
def zero():
    return {"v": VERSION, "off": 0, "by": {}, "turn": {}, "start": "", "pending": "", "last": None, "model": None,
            "ctx": 0, "base": 0, "calls": 0, "tools": 0, "tool": None, "title": None, "custom": None, "first": None,
            "sent": None, "spawned": {}}


def add(st, rows, ts, sign):
    for key, row in rows:
        for bucket in (st["by"], st["turn"]) if ts >= st["start"] else (st["by"],):
            have = bucket.setdefault(key, [0] * 6)
            for i, n in enumerate(row):
                have[i] += sign * n


def rows_of(model, usage):
    rows = [(price_key(model, usage), row_of(usage))]
    # An advisor's tokens are billed at its own model and are not in the top-level counts.
    for it in usage.get("iterations") or []:
        if it.get("type") == "advisor_message" and it.get("model"):
            rows.append((price_key(it["model"], it), row_of(it)))
    return rows


def is_prompt(d):
    """A line the person typed, not a tool result, a meta line or a background task's notice."""
    if d.get("type") != "user" or d.get("isMeta") or d.get("isCompactSummary"):
        return False
    c = (d.get("message") or {}).get("content")
    if isinstance(c, list):
        c = next((x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text"),
                 "image" if any(isinstance(x, dict) and x.get("type") == "image" for x in c) else None)
    return isinstance(c, str) and not c.startswith(("<local-command-", "<task-notification"))


def clean(text):
    """One line, without the control characters a transcript could use to drive the terminal."""
    return " ".join(re.sub(r"[\x00-\x1f\x7f-\x9f]", " ", str(text or "")).split())


def tool_label(block):
    name, inp = block.get("name") or "tool", block.get("input") or {}
    path = inp.get("file_path") or inp.get("path") or inp.get("notebook_path")
    what = os.path.basename(str(path).rstrip("/")) if path else \
        inp.get("description") or inp.get("command") or inp.get("pattern") or inp.get("query") or inp.get("url") or ""
    return clean(f"{name.split('__')[-1]} {what}")[:80]


def read_line(st, d):
    ts, kind = d.get("timestamp") or "", d.get("type")
    if ts and not st["first"]:
        st["first"] = ts
    if kind == "ai-title":
        st["title"] = d.get("aiTitle") or st["title"]
    elif kind == "custom-title":
        st["custom"] = d.get("customTitle") or st["custom"]
    elif kind == "attachment" and (d.get("attachment") or {}).get("type") == "model_call":
        # Side calls (compaction, recaps): one line with what was sent, one with what came back.
        a = d["attachment"]
        if a.get("sent"):
            st["sent"] = a["sent"].get("model") or st["sent"]
        usage = (a.get("came") or {}).get("usage")
        if usage:
            add(st, rows_of(st["sent"], usage), ts, 1)
            st["calls"] += 1
    elif kind == "user" and is_prompt(d):
        st["pending"] = ts  # the turn starts here once the model answers it (/model and the like never do)
    elif kind == "assistant":
        msg = d.get("message") or {}
        for c in msg.get("content") or []:
            if isinstance(c, dict) and c.get("type") == "tool_use":
                st["tools"] += 1
                st["tool"] = tool_label(c)
                if c.get("name") in ("Agent", "Task"):
                    st["spawned"][c.get("id")] = 1
        usage, model, mid = msg.get("usage"), msg.get("model"), msg.get("id")
        if not usage or not model or model == "<synthetic>":
            return
        if st["pending"]:
            st["start"], st["turn"], st["pending"] = st["pending"], {}, ""
        rows = rows_of(model, usage)
        if st["last"] and mid and st["last"][0] == mid:
            add(st, st["last"][1], st["last"][2], -1)  # one line per content block, each with the whole usage
        else:
            st["calls"] += 1
        add(st, rows, ts, 1)
        st["last"], st["model"] = [mid, rows, ts], model
        st["ctx"] = sum(rows[0][1][i] for i in (0, 2, 3, 4))
        st["base"] = st["base"] or st["ctx"]  # first request: system prompt, tools, rules, skills, MCP


def scan(path, st, start=None):
    """Reads what `path` gained. `start` is the parent's turn start, for a subagent or the side calls."""
    size = os.path.getsize(path)
    if st.get("v") != VERSION or size < st.get("off", 0):
        st.clear()
        st.update(zero())
    if start is not None and start != st["start"]:
        st["start"], st["turn"] = start, {}
    if size == st["off"]:
        return st
    with open(path, "rb") as f:
        f.seek(st["off"])
        data = f.read()
    end = data.rfind(b"\n") + 1  # whole lines only
    st["off"] += end
    for line in data[:end].splitlines():
        try:
            d = json.loads(line)
        except ValueError:
            continue
        if start is not None and d.get("type") == "user":
            continue  # a subagent's turn is its parent's
        read_line(st, d)
    return st


# ---- sessions ------------------------------------------------------------------------------------
def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def is_alive(pid, proc_start):
    if os.path.isdir("/proc/self"):
        try:
            with open(f"/proc/{pid}/stat") as f:
                # field 22, counted after the command name, which may hold spaces
                started = f.read().rsplit(")", 1)[1].split()[19]
        except (OSError, IndexError):
            return False
        return not proc_start or str(proc_start) == started  # a reused pid has another start time
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def transcript(root, cwd, sid):
    own = os.path.join(root, "projects", re.sub(r"[^A-Za-z0-9]", "-", cwd), sid + ".jsonl")
    if os.path.exists(own):
        return own
    hits = glob.glob(os.path.join(root, "projects", "*", sid + ".jsonl"))
    return max(hits, key=os.path.getmtime) if hits else None


def figures(st):
    usd, guessed = cost_of(st["by"])
    turn_usd, turn_guessed = cost_of(st["turn"])

    def tokens(by):
        t = [sum(r[i] for r in by.values()) for i in range(6)]
        return {"in": t[0], "out": t[1], "cacheRead": t[2], "cacheWrite": t[3] + t[4]}
    return {"total": {"usd": usd, "isEstimated": guessed, **tokens(st["by"])},
            "turn": {"usd": turn_usd, "isEstimated": turn_guessed, **tokens(st["turn"])}}


def window_of(model, ctx):
    small = any(m in (model or "") for m in PRICES["small_window"])
    return 200_000 if small and ctx <= 200_000 else 1_000_000


def subagents(folder, start, cache, keep, is_busy):
    out = []
    # recursive for the agents of workflows; the copies under remote-control/ are outside this folder
    for path in glob.glob(os.path.join(glob.escape(folder), "**", "agent-*.jsonl"), recursive=True):
        try:
            st = scan(path, cache.setdefault(path, zero()), start)
            mtime = os.path.getmtime(path)
        except OSError:
            continue
        keep.add(path)
        meta = read_json(path[:-6] + ".meta.json")
        is_running = is_busy and not meta.get("finished") and time.time() - mtime < STALE_S
        out.append({"id": os.path.basename(path)[6:-6], "type": clean(meta.get("agentType")) or "agent",
                    "description": clean(meta.get("description") or meta.get("name")), "model": st["model"],
                    "status": "running" if is_running else "done" if meta.get("finished") else "stopped",
                    "startedAt": st["first"], "updatedAt": int(mtime * 1000), "tool": st["tool"], "ctx": st["ctx"],
                    "toolUseId": meta.get("toolUseId"), "spawned": list(st["spawned"]), "parentId": None, **figures(st)})
    owner = {use: a["id"] for a in out for use in a["spawned"]}
    for a in out:
        a["parentId"] = owner.get(a.pop("toolUseId"))
        del a["spawned"]
    return sorted(out, key=lambda a: a["startedAt"] or "")


def collect(root, cache):
    keep, sessions = set(), []
    for p in glob.glob(os.path.join(root, "sessions", "*.json")):
        s = read_json(p)
        pid, sid, cwd = s.get("pid"), s.get("sessionId"), s.get("cwd")
        if not (pid and sid and cwd and is_alive(pid, s.get("procStart"))):
            continue
        path, st, extra, subs, mtime = transcript(root, cwd, sid), zero(), zero(), [], None
        if path:
            st = scan(path, cache.setdefault(path, zero()))
            keep.add(path)
            mtime = int(os.path.getmtime(path) * 1000)
            folder = os.path.join(path[:-6], "subagents")
            # a background agent goes on after its parent's turn ended, so the parent need only be alive
            subs = subagents(folder, st["start"], cache, keep, True)
            side = os.path.join(folder, "model-calls", "calls.jsonl.record")
            if os.path.exists(side):
                extra = scan(side, cache.setdefault(side, zero()), st["start"])
                keep.add(side)
        status = s.get("status") or "idle"
        sessions.append({"id": sid, "name": clean(st["custom"] or s.get("name") or st["title"] or os.path.basename(cwd)),
                         "cwd": cwd, "status": "waiting" if "wait" in status else "busy" if status == "busy" else "idle",
                         "model": st["model"], "ctx": st["ctx"], "base": min(st["base"], st["ctx"]), "window": window_of(st["model"], st["ctx"]),
                         "tool": st["tool"], "calls": st["calls"], "tools": st["tools"],
                         "startedAt": s.get("startedAt"), "updatedAt": mtime, "extra": figures(extra),
                         "subagents": subs, **figures(st)})
    for gone in set(cache) - keep:
        del cache[gone]
    return sorted(sessions, key=lambda s: s["startedAt"] or 0)


def main():
    root = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
    state = os.environ.get("BRUTAL_METRICS_STATE") or os.path.expanduser("~/.cache/brutal-metrics-claude/state.json")
    cache = read_json(state)
    sessions = collect(root, cache)
    try:
        os.makedirs(os.path.dirname(state), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(state))  # several sessions run this at once
        with os.fdopen(fd, "w") as f:
            json.dump(cache, f)
        os.replace(tmp, state)
    except OSError as e:
        print(f"state: {e}", file=sys.stderr)
    json.dump({"now": int(time.time() * 1000), "sessions": sessions}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
