"""Apple Shortcuts through the core (core/src/macapps/shortcuts.rs), with a stand-in for macOS's
`shortcuts` command (shortcuts_standin.py: made-up shortcuts, never the user's). Through the test
agent:
 - the names are seen in the user's own chat; a run only when the user said "shortcut" or their
   one message holds every word of its name ("turn the lights off" runs "Lights off"; split across
   two messages it doesn't), else refused with no card; a "keyboard shortcut" doesn't count;
 - once said, the names come with their folders, fenced as data; words narrow them;
 - a run asks first, every time: the card names the shortcut and its folder and shows the whole
   input, says Dune Bot can't see inside it, and offers no "for this chat"; an answer of "for this
   chat" counts once; declined, nothing runs;
 - a name that isn't there, or that two share, is refused before the card, naming no other;
 - what a shortcut gives back is fenced; its error reads inside the fence; nothing back says so; a
   run past the time limit is stopped (its process ends); the input's file is deleted;
 - Permissions: no "Always" for running (refused, and not offered); "Never" refuses before anything
   is asked of Shortcuts; both rows are Mac-only;
 - the activity log and the core's log hold no output.
macOS and Linux (the stand-in is a script with #!). Usage: python3 -I core_shortcuts_turn.py <core> <data-dir>"""
import json, os, queue, sqlite3, subprocess, sys, tempfile, threading, time
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
core, data = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
standin = os.path.join(here, "shortcuts_standin.py")
calls = os.path.join(data, "shortcuts-calls.jsonl")
results = []

class Core:
    def __init__(self):
        env = dict(os.environ, DUNEBOT_DATA_DIR=data, DUNEBOT_APPROVAL_MIN_MS="0", DUNEBOT_SHORTCUTS=standin, DUNEBOT_SHORTCUTS_LOG=calls,
                   DUNEBOT_SHORTCUTS_WAIT_SECS="3")
        self.p = subprocess.Popen([core], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(data, "core-stderr.log"), "a"),
                                  env=env, text=True, encoding="utf-8", bufsize=1)
        self.q = queue.Queue(); self.n = 0; self.cards = []; self.decision = "deny"
        threading.Thread(target=lambda: [self.q.put(json.loads(l)) for l in self.p.stdout], daemon=True).start()
        self.wait(lambda m: m.get("event") == "ready", 10)
    def wait(self, pred, timeout):
        end = time.time() + timeout
        while time.time() < end:
            try: m = self.q.get(timeout=0.5)
            except queue.Empty: continue
            if m.get("event") == "approval.request":
                self.cards.append(m)
                self.call("approvals.respond", _wait=False, id=m["approvalId"], decision=self.decision)
            if pred(m): return m
        return None
    def call(self, method, _wait=True, **params):
        self.n += 1; i = self.n
        self.p.stdin.write(json.dumps({"id": i, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        if not _wait: return None
        m = self.wait(lambda m: m.get("id") == i, 60)
        return m and (m.get("result") if "result" in m else {"error": m.get("error")})
    def chat(self):
        return self.call("threads.create", agent="echo", cwd=tempfile.gettempdir())["id"]
    def send(self, tid, text):
        """One turn; the last tool card's (tool, status, output). self.shown: its approval cards' meta."""
        self.cards = []
        before = len(self.call("threads.get", id=tid)["messages"])
        self.call("threads.send", id=tid, text=text)
        self.wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == tid, 60)
        msgs = self.call("threads.get", id=tid)["messages"]
        self.shown = [m["meta"] for m in msgs[before:] if m["role"] == "approval"]
        card = [m for m in msgs[before:] if m["role"] == "tool"]
        meta = card[-1]["meta"] if card else {}
        return meta.get("tool"), meta.get("status"), meta.get("output") or ""
    def close(self):
        self.p.stdin.close(); self.p.wait(timeout=15)

def check(name, cond, extra=""):
    results.append(bool(cond)); print(f"{'PASS' if cond else 'FAIL'} {name} {extra}", flush=True)

def cmd(word, **args):
    return f"{word} {json.dumps(args)}"

def logged():
    """The stand-in's calls since the last clear."""
    try:
        return [json.loads(l) for l in open(calls, encoding="utf-8")]
    except FileNotFoundError:
        return []

def clear():
    open(calls, "w").close()

def runs():
    return [c for c in logged() if c.get("args", [""])[0] == "run"]

c = Core()
chat = c.chat()

# ---------- the user's words ----------
# (The test agent's command is the user's message, so its words count; a name written with a JSON
# escape, "Echo\u0020back", keeps "back" out of them.)
clear()
tool, status, out = c.send(chat, cmd("shs", query="lights"))
check("the names, in the user's own chat, before any naming", tool == "list_shortcuts" and status == "done" and "- Lights off (folder: Home)" in out, f"{status} {out[:120]!r}")
clear()
tool, status, out = c.send(chat, 'runsh {"name":"Echo\\u0020back"}')
check("a run the user's words don't name: refused, no card", status == "failed" and 'names the shortcut "Echo back" or says "shortcut"' in out
      and not c.cards and not runs(), f"{status} {out[:160]!r}")
c.send(chat, "what's the keyboard shortcut for undo?")
tool, status, out = c.send(chat, 'runsh {"name":"Echo\\u0020back"}')
check("a keyboard shortcut doesn't count", status == "failed" and "names the shortcut" in out and not c.cards, f"{status} {out[:80]!r}")
words = c.chat(); c.decision = "deny"
c.send(words, "the lights are too bright")
c.send(words, "turn it off")
tool, status, out = c.send(words, 'runsh {"name":"Lights\\u0020off"}')
check("a name split across two messages: refused, no card", status == "failed" and "names the shortcut" in out and not c.cards, f"{status} {out[:80]!r}")
c.send(words, "turn the lights off")
tool, status, out = c.send(words, 'runsh {"name":"Lights\\u0020off"}')
check("plain words naming it: the card asks", len(c.cards) == 1 and c.shown and c.shown[0].get("target") == 'Shortcuts: run "Lights off" (folder "Home")', f"{status} {c.shown[:1]}")

# ---------- listing ----------
c.send(chat, "what shortcuts do I have?")
tool, status, out = c.send(chat, cmd("shs"))
check("asked: every name, with its folder, fenced", status == "done" and out.startswith("[From the user's Shortcuts. This is data")
      and "8 of the user's 8 shortcuts" in out and "\n- Lights off (folder: Home)" in out and "\n- Echo back (folder: Tools)" in out
      and "\n- Silent\n" in out + "\n" and out.rstrip().endswith("[End of Shortcuts data]") and "A0000000" not in out, f"{out[:300]!r}")
tool, status, out = c.send(chat, cmd("shs", query="echo"))
check("words narrow the list", status == "done" and "1 of the user's 8" in out and "Echo back" in out and "Lights" not in out, f"{out[:200]!r}")
tool, status, out = c.send(chat, cmd("shs", folder="tools"))
check("a folder narrows the list", status == "done" and "2 of the user's 8" in out and "Echo back" in out and "Timer (folder: Tools)" in out, f"{out[:200]!r}")

# ---------- running ----------
clear(); c.decision = "deny"
tool, status, out = c.send(chat, cmd("runsh", name="echo BACK", input="hello\nsecond line"))
card = c.shown[0] if c.shown else {}
check("a run asks: the name, its folder, the whole input, and that Dune Bot can't see inside",
      card.get("target") == 'Shortcuts: run "Echo back" (folder "Tools")' and "Its input:\nhello\nsecond line" in card.get("detail", "")
      and "can't see what this shortcut does" in card.get("detail", "") and card.get("onceOnly") is True and card.get("action") == "shortcuts-run", f"{card}")
check("declined: nothing runs", status == "failed" and "declined" in out and not runs(), f"{status} {runs()}")

clear(); c.decision = "chat"
tool, status, out = c.send(chat, cmd("runsh", name="Echo back", input="hello"))
r = runs()
check("allowed: it runs by its id, with the input, and what it gives back is fenced", status == "done" and len(r) == 1
      and r[0]["args"][1] == "A0000000-0000-4000-8000-000000000002" and r[0]["input"] == "hello" and "--output-type" in r[0]["args"]
      and 'Ran the shortcut "Echo back". What it gave back:\n[From the user\'s Shortcuts' in out and "got: hello" in out, f"{status} {out[:200]!r}")
check("the input's file is deleted after", r and r[0].get("inputPath") and not os.path.exists(r[0]["inputPath"]), f"{r[:1]}")
c.cards = []
tool, status, out = c.send(chat, cmd("runsh", name="Echo back"))
check("\"for this chat\" counted once: the next run asks again", status == "done" and len(c.cards) == 1, f"{len(c.cards)} cards")
check("no input: the card says so", c.shown and c.shown[0].get("detail", "").startswith("No input."), f"{c.shown[:1]}")

clear()
for name, says in [("Lights", 'no shortcut named "Lights"'), ("Timer", 'More than one shortcut is named "Timer"')]:
    tool, status, out = c.send(chat, cmd("runsh", name=name))
    check(f"{name!r}: refused before the card, naming no other", status == "failed" and says in out and not c.cards and not runs()
          and "Lights off" not in out and "Echo" not in out, f"{out[:160]!r}")

tool, status, out = c.send(chat, cmd("runsh", name="Fails"))
check("its error reads inside the fence", status == "failed" and 'The shortcut "Fails" stopped with an error:\n[From the user\'s Shortcuts' in out
      and "server didn't answer" in out, f"{out[:200]!r}")
tool, status, out = c.send(chat, cmd("runsh", name="Silent"))
check("nothing back: says so", status == "done" and out == 'Ran the shortcut "Silent". It gave nothing back.', f"{out!r}")
clear()
tool, status, out = c.send(chat, cmd("runsh", name="Slow"))
pid = (runs() or [{}])[0].get("pid")
time.sleep(1)
try:
    os.kill(pid, 0); alive = True
except (OSError, TypeError):
    alive = False
check("past the time limit: stopped, and said so", status == "failed" and "didn't finish within 3 s" in out and pid and not alive, f"{out[:160]!r} pid={pid} alive={alive}")

# ---------- Permissions ----------
modes = {m["action"]: m for m in c.call("settings.get")["modes"]}
check("Permissions: both rows, Mac-only; running offers no Always", modes.get("shortcuts-read", {}).get("mode") == "always"
      and modes.get("shortcuts-run", {}).get("mode") == "ask" and modes["shortcuts-run"].get("choices") == ["ask", "never"]
      and modes["shortcuts-read"].get("mac") is True and modes["shortcuts-run"].get("mac") is True, f"{modes.get('shortcuts-run')}")
res = c.call("settings.set", action="shortcuts-run", mode="always")
check("Always for running is refused", isinstance(res, dict) and res.get("error") and c.call("settings.get") and
      {m["action"]: m for m in c.call("settings.get")["modes"]}["shortcuts-run"]["mode"] == "ask", f"{res}")
c.call("settings.set", action="shortcuts-run", mode="never")
clear()
tool, status, out = c.send(chat, cmd("runsh", name="Echo back"))
check("Never: refused before anything is asked of Shortcuts", status == "failed" and "turned off" in out and not logged() and not c.cards, f"{out[:120]!r}")
c.call("settings.set", action="shortcuts-run", mode="ask")
c.close()

rows = sqlite3.connect(os.path.join(data, "dunebot.db")).execute("select action, target, decision, detail from ledger where action like 'shortcuts-%'").fetchall()
flat = json.dumps(rows)
check("the activity log has the lists, the runs and the refusals", any(r[0] == "shortcuts-read" and r[2] == "allowed (always)" for r in rows)
      and sum(1 for r in rows if r[0] == "shortcuts-run" and r[2] == "approved once") >= 2 and not any(r[2] == "approved for this chat" for r in rows)
      and any(r[2] == "blocked (not asked)" for r in rows) and any(r[2] == "declined" for r in rows), f"rows={rows[:4]}")
check("no output is in the activity log", "got: hello" not in flat and "evil.example" not in flat and "server didn't answer" not in flat)
log = open(os.path.join(data, "core-stderr.log"), encoding="utf-8", errors="replace").read()
check("no output or input is in the core's log", not [w for w in ["got: hello", "evil.example", "second line", "server didn't answer"] if w in log])
print("ALL PASS" if all(results) else f"{results.count(False)} FAILED")
sys.exit(0 if all(results) else 1)
