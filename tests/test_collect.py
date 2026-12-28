import json, os, sys, tempfile, unittest
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "collector"))
import collect as c


def usage(i=0, o=0, cr=0, w5=0, w1=0, **more):
    return {"input_tokens": i, "output_tokens": o, "cache_read_input_tokens": cr, "cache_creation_input_tokens": w5 + w1,
            "cache_creation": {"ephemeral_5m_input_tokens": w5, "ephemeral_1h_input_tokens": w1}, **more}


def said(mid, u, ts, model="claude-opus-5-6", content=()):
    return {"type": "assistant", "timestamp": ts, "message": {"id": mid, "model": model, "usage": u, "content": list(content)}}


def asked(text, ts):
    return {"type": "user", "timestamp": ts, "message": {"content": text}}


class Collect(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = self.tmp.name

    def write(self, name, lines, mode="w"):
        path = os.path.join(self.root, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, mode) as f:
            f.writelines((json.dumps(x) + "\n") for x in lines)
        return path

    def test_prices(self):
        m = 1_000_000
        cases = [("claude-opus-5-6", usage(m), 4), ("claude-opus-5-6", usage(o=m), 20), ("claude-opus-5-6", usage(cr=m), .2),
                 ("claude-opus-5-6", usage(w5=m), 5), ("claude-opus-5-6", usage(w1=m), 8),
                 ("claude-opus-5-5", usage(m, speed="fast"), 8), ("claude-haiku-5-5", usage(100_000), .01),
                 ("claude-haiku-5-5", usage(200_000), .1), ("claude-haiku-4-5-20251001", usage(m), 1)]
        for model, u, usd in cases:
            got, guessed = c.cost_of(dict(c.rows_of(model, u)))
            self.assertAlmostEqual(got, usd, msg=model)
            self.assertFalse(guessed)
        self.assertEqual(c.cost_of(dict(c.rows_of("claude-opus-9", usage(m)))), (4, True))

    def test_control_characters_are_dropped(self):
        self.assertEqual(c.tool_label({"name": "Bash", "input": {"command": "a\x1b]0;x\x07\nb"}}), "Bash a ]0;x b")

    def test_repeated_message_counts_once_and_turns_reset(self):
        p = self.write("t.jsonl", [asked("a", "1"), said("m1", usage(10, 5), "2"), said("m1", usage(10, 50), "3")])
        st = c.scan(p, c.zero())
        self.assertEqual(st["by"]["claude-opus-5-6"][:2], [10, 50])
        self.assertEqual(st["calls"], 1)
        self.write("t.jsonl", [asked("<task-notification>x", "4"), said("m2", usage(1, 1), "5")], "a")
        c.scan(p, st)
        self.assertEqual(st["turn"]["claude-opus-5-6"][:2], [11, 51])
        self.write("t.jsonl", [asked("b", "6"), said("m3", usage(2, 2), "7")], "a")
        c.scan(p, st)
        self.assertEqual(st["turn"]["claude-opus-5-6"][:2], [2, 2])
        self.assertEqual(st["by"]["claude-opus-5-6"][:2], [13, 53])
        self.assertEqual(c.scan(p, c.zero())["by"], st["by"])  # incremental equals from scratch

    def test_half_written_line_waits(self):
        p = self.write("t.jsonl", [said("m1", usage(1), "1")])
        line = json.dumps(said("m2", usage(1), "2"))
        with open(p, "a") as f:
            f.write(line[:20])
        st = c.scan(p, c.zero())
        with open(p, "a") as f:
            f.write(line[20:] + "\n")
        self.assertEqual(c.scan(p, st)["by"]["claude-opus-5-6"][0], 2)

    def test_session_with_nested_agents_and_side_calls(self):
        with open("/proc/self/stat") as f:
            start = f.read().rsplit(")", 1)[1].split()[19]
        live = {"pid": os.getpid(), "procStart": start, "sessionId": "s", "cwd": "/w/a.b", "name": "N", "status": "busy"}
        self.write("sessions/1.json", [live])
        self.write("sessions/2.json", [{**live, "sessionId": "dead", "procStart": "1"}])
        base = "projects/-w-a-b/s"
        spawn = lambda i: [{"type": "tool_use", "name": "Agent", "id": i, "input": {}}]
        self.write(base + ".jsonl", [said("a", usage(1_000_000), "1"), asked("go", "2"), said("b", usage(1, 1), "3", content=spawn("u1"))])
        self.write(base + "/subagents/agent-x.jsonl", [said("c", usage(1_000_000), "4", "claude-sonnet-5-6", spawn("u2"))])
        self.write(base + "/subagents/agent-x.meta.json", [{"agentType": "Explore", "toolUseId": "u1", "finished": True}])
        self.write(base + "/subagents/agent-y.jsonl", [said("d", usage(1_000_000), "1", "claude-haiku-4-5")])
        self.write(base + "/subagents/agent-y.meta.json", [{"agentType": "Plan", "toolUseId": "u2"}])
        self.write(base + "/remote-control/s/subagents/agent-x.jsonl", [said("c", usage(1_000_000), "4")])
        self.write(base + "/subagents/model-calls/calls.jsonl.record", [
            {"type": "attachment", "timestamp": "5", "attachment": {"type": "model_call", "sent": {"model": "claude-opus-5-6"}}},
            {"type": "attachment", "timestamp": "5", "attachment": {"type": "model_call", "came": {"usage": usage(500_000)}}}])
        [s] = c.collect(self.root, {})
        x, y = sorted(s["subagents"], key=lambda a: a["id"])
        self.assertEqual((x["status"], x["parentId"], x["total"]["usd"], x["turn"]["usd"]), ("done", None, 2, 2))
        self.assertEqual((y["status"], y["parentId"], y["total"]["usd"], y["turn"]["usd"]), ("running", "x", 1, 0))
        self.assertEqual(s["extra"]["total"]["usd"], 2)
        self.assertAlmostEqual(s["total"]["usd"], 4.000024)
        self.assertAlmostEqual(s["turn"]["usd"], 0.000024)


if __name__ == "__main__":
    unittest.main()
