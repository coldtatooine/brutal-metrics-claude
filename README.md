# Brutal Metrics for Claude Code

A sidebar that lists every live Claude Code session on this machine with its subagents, and estimates what each
one costs. The Claude Code sibling of [brutal-metrics for Herdr](https://github.com/coldtatooine/brutal-metrics).

- **Summary**: estimated cost, agents, subagents, tokens, cache hit rate and the fullest context window. It turns
  rust when a session needs you.
- **One card per session**: status, context bar, cost split into `MAIN + SUB + SIDE` (side calls are compactions and recaps).
![Sidebar](preview.png)

- **Subagents** nested under the agent that started them: type, task, model, tokens, state and cost. Running ones come first.
- `TOTAL` / `LAST TURN` switch the period; `SESSION` / `PROJECT` / `ALL` pick the sessions.

A session is marked `NEEDS YOU` when a Claude Code permission prompt is open, or when another mod opens a pane
asking for the keyboard mid-turn (such as `blast-radius` holding a command); the latter also sends a notification.

`/metrics` shows or hides the sidebar. The choice is kept for the next sessions. On its own it opens from 144
terminal columns; `/metrics` opens it at any width.

## Cost

An estimate at Anthropic's API list prices, not what a subscription bills. Prices are in `collector/prices.json`.
A model missing from it is priced as its family's current one and shows a `~`.

## Install

Needs Python 3. Link this folder into the global skills folder; every new session loads it:

```bash
ln -s "$PWD" ~/.claude/skills/brutal-metrics
```

## What it reads

Every 5 s while the sidebar is open, `collector/collect.py` reads `~/.claude/sessions/*.json` and those sessions'
transcripts. It keeps offsets and totals in `~/.cache/brutal-metrics-claude/state.json` and makes no network request.

## Tests

```bash
python3 tests/test_collect.py
claude plugin test .
```

## License

[MIT](LICENSE)
