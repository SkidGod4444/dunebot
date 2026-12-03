"""Commands that read PDFs and Word files go through "Read PDFs and Word files" (lookonly.rs
`documents`, tools.rs run_command), with made-up documents only (scripts/fixtures/documents/), never
the user's. Through the test agent's "run":
 - whatever "Run a command" says (Always here), a command naming a document asks first: one card
   naming the file and what reads it, never its text; declined runs nothing; "for this chat" lets the
   next one through; a renamed document is found by what's in it; a text file never asks;
 - when the command's own card shows anyway (Ask; Windows' Auto; a schedule's chat), it is the one
   card and says which documents it reads;
 - Always runs it on the command's own rules; Never refuses it; "Run a command" on Never refuses it
   with no card; a bot not let read documents is refused;
 - the activity log and the core's log hold paths and kinds only, never the text.
Every system (cmd's `type` on Windows, `cat` elsewhere). Usage: python3 -I core_doccmd_turn.py <core> <data-dir>"""
import json, os, queue, shutil, sqlite3, subprocess, sys, tempfile, threading, time
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
core, data = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__))
fixtures = os.path.join(here, "fixtures", "documents")
docs = tempfile.mkdtemp(prefix="dunebot-doccmd-")
results = []
WIN = os.name == "nt"
CAT = "type" if WIN else "cat"

shutil.copy(os.path.join(fixtures, "plain.pdf"), os.path.join(docs, "lease.pdf"))
shutil.copy(os.path.join(fixtures, "report.docx"), os.path.join(docs, "CV.docx"))
shutil.copy(os.path.join(fixtures, "plain.pdf"), os.path.join(docs, "scan.bin"))
with open(os.path.join(docs, "notes.txt"), "w", encoding="utf-8", newline="\n") as f:
    f.write("plain words in a text file\n")
os.makedirs(os.path.join(docs, ".ssh"))
shutil.copy(os.path.join(fixtures, "plain.pdf"), os.path.join(docs, ".ssh", "lease.pdf"))
SSH = os.path.join(".ssh", "lease.pdf")
# For folder searches: a compressed PDF (made-up; a NUL byte early on, so grep and rg leave it out)
# and an uncompressed one (no NUL byte: they show its lines).
for d in ["squeezed", "open"]:
    os.makedirs(os.path.join(docs, d))
shutil.copy(os.path.join(fixtures, "made-by-macos.pdf"), os.path.join(docs, "squeezed", "made.pdf"))
with open(os.path.join(docs, "open", "plain.pdf"), "wb") as f:
    f.write(b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\nBT (made-up rent words) Tj ET\n%%EOF\n")
CP = "copy" if WIN else "cp"

class Core:
    def __init__(self):
        env = dict(os.environ, DUNEBOT_DATA_DIR=data, DUNEBOT_APPROVAL_MIN_MS="0")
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
        return self.call("threads.create", agent="echo", cwd=docs)["id"]
    def send(self, tid, text):
        """One turn; the last tool card's (tool, status, output). self.shown: its approval cards' meta."""
        self.cards = []
        before = len(self.call("threads.get", id=tid)["messages"])
        self.call("threads.send", id=tid, text=text)
        self.wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == tid, 60)
        msgs = self.call("threads.get", id=tid)["messages"][before:]
        self.shown = [m["meta"] for m in msgs if m["role"] == "approval"]
        card = [m for m in msgs if m["role"] == "tool"]
        meta = card[-1]["meta"] if card else {}
        return meta.get("tool"), meta.get("status"), meta.get("output") or ""
    def close(self):
        self.p.stdin.close(); self.p.wait(timeout=15)

def check(name, cond, extra=""):
    results.append(bool(cond)); print(f"{'PASS' if cond else 'FAIL'} {name} {extra}", flush=True)

def ledger(action):
    return sqlite3.connect(os.path.join(data, "dunebot.db")).execute("select action, target, decision, detail from ledger where action = ?", (action,)).fetchall()

c = Core()
every_card = []
modes = {m["action"]: m for m in c.call("settings.get")["modes"]}
check("by default documents ask and commands are on Auto", modes["documents-read"]["mode"] == "ask" and modes["run-command"]["mode"] == "auto", f"{modes['run-command']}")

# ---------- "Run a command" on Always: the documents' card still shows ----------
c.call("settings.set", action="run-command", mode="always")
chat = c.chat()
c.decision = "deny"
tool, status, out = c.send(chat, f"run {CAT} lease.pdf")
every_card += c.shown
check("a command naming a PDF asks first: one card naming it and what reads it; declined runs nothing",
      tool == "run_command" and len(c.shown) == 1 and c.shown[0]["action"] == "documents-read" and c.shown[0]["target"].endswith("lease.pdf")
      and c.shown[0]["detail"] == f"a PDF, read by a command ({CAT})" and status == "failed" and "declined" in out and "Pune" not in out, f"{c.shown} {status} {out[:120]!r}")
tool, status, out = c.send(chat, f"run {CAT} notes.txt")
check("a text file runs with no card", status == "done" and "plain words in a text file" in out and not c.shown, f"{c.shown} {out!r}")
tool, status, out = c.send(chat, f"run {CAT} {SSH}")
every_card += c.shown
check("a document in an off-limits place still asks (by its name; nothing there is looked inside)", len(c.shown) == 1 and c.shown[0]["action"] == "documents-read"
      and c.shown[0]["target"].endswith(SSH) and status == "failed", f"{c.shown}")
tool, status, out = c.send(chat, f"run {CAT} scan.bin")
every_card += c.shown
check("a PDF under another name is found by what's in it", len(c.shown) == 1 and c.shown[0]["action"] == "documents-read" and c.shown[0]["target"].endswith("scan.bin")
      and c.shown[0]["detail"].startswith("a document, read by a command") and status == "failed", f"{c.shown}")
c.decision = "chat"
tool, status, out = c.send(chat, f"run {CAT} CV.docx")
every_card += c.shown
check("\"for this chat\" on the documents' card runs it", len(c.shown) == 1 and c.shown[0]["detail"] == f"a Word document, read by a command ({CAT})" and status == "done", f"{c.shown} {status} {out[:80]!r}")
c.decision = "deny"
tool, status, out = c.send(chat, f"run {CAT} lease.pdf")
check("and covers the rest of the chat", not c.shown and status == "done", f"{c.shown} {status}")
if not WIN:
    other = c.chat()
    tool, status, out = c.send(other, "run grep -a -r Pune .")
    every_card += c.shown
    check("a search showing binary files as text, in a folder holding documents, asks", len(c.shown) == 1 and c.shown[0]["action"] == "documents-read"
          and c.shown[0]["detail"] == "the PDF or Word files in a folder it goes through, read by a command (grep)" and status == "failed", f"{c.shown}")
    tool, status, out = c.send(other, "run grep -r Pune .")
    check("so does a plain recursive search where a PDF is (grep shows an uncompressed PDF's lines)", len(c.shown) == 1 and c.shown[0]["action"] == "documents-read" and status == "failed", f"{c.shown}")
    tool, status, out = c.send(other, "run strings $(ls *.pdf)")
    check("names handed on to another program ask", len(c.shown) == 1 and c.shown[0]["action"] == "documents-read" and status == "failed", f"{c.shown}")
    tool, status, out = c.send(other, "run ls -l lease.pdf CV.docx")
    check("a command that only lists them doesn't ask", not c.shown and status == "done" and "lease.pdf" in out, f"{c.shown} {out!r}")

# ---------- the command's own card shows anyway: one card, saying which documents ----------
c.call("settings.set", action="run-command", mode="ask")
asked = c.chat()
c.decision = "once"
tool, status, out = c.send(asked, f"run {CAT} lease.pdf")
every_card += c.shown
check("\"Run a command\" on Ask: one card, the command's, naming the document", len(c.shown) == 1 and c.shown[0]["action"] == "run-command"
      and "It reads a PDF: " in c.shown[0]["detail"] and c.shown[0]["detail"].rstrip().endswith("lease.pdf") and status == "done", f"{c.shown} {status}")
c.decision = "deny"
tool, status, out = c.send(asked, f"run {CAT} CV.docx")
check("declining that card runs nothing", len(c.shown) == 1 and c.shown[0]["action"] == "run-command" and status == "failed" and "declined" in out, f"{c.shown} {status}")
c.call("settings.set", action="run-command", mode="auto")
auto = c.chat()
tool, status, out = c.send(auto, f"run {CAT} lease.pdf")
every_card += c.shown
want = "run-command" if WIN else "documents-read"
check(f"Auto: one card ({want}; on Windows every command asks)", len(c.shown) == 1 and c.shown[0]["action"] == want and status == "failed", f"{c.shown}")

# ---------- Always, Never ----------
c.call("settings.set", action="run-command", mode="always")
c.call("settings.set", action="documents-read", mode="always")
fresh = c.chat()
tool, status, out = c.send(fresh, f"run {CAT} lease.pdf")
check("Always on both: it runs, no card", not c.shown and status == "done", f"{c.shown} {status} {out[:80]!r}")
c.call("settings.set", action="documents-read", mode="never")
for mode in ["always", "ask"]:
    c.call("settings.set", action="run-command", mode=mode)
    tool, status, out = c.send(fresh, f"run {CAT} lease.pdf")
    check(f"documents on Never, commands on {mode}: refused, no card", status == "failed" and '"Read PDFs and Word files" is turned off' in out and not c.shown, f"{c.shown} {out!r}")
c.call("settings.set", action="run-command", mode="always")
tool, status, out = c.send(fresh, f"run {CAT} {SSH}")
check("documents on Never: one in an off-limits place is refused too", status == "failed" and '"Read PDFs and Word files" is turned off' in out and not c.shown, f"{c.shown} {out!r}")
tool, status, out = c.send(fresh, f"run {CAT} notes.txt")
check("documents on Never: a text file still runs", status == "done" and "plain words" in out, f"{out!r}")
c.call("settings.set", action="documents-read", mode="ask")
c.call("settings.set", action="run-command", mode="never")
tool, status, out = c.send(fresh, f"run {CAT} lease.pdf")
check("\"Run a command\" on Never: refused, with no documents' card first", status == "failed" and '"Run a command" is turned off' in out and not c.shown, f"{c.shown} {out!r}")
c.call("settings.set", action="run-command", mode="always")

# ---------- a schedule's chat and a bot's ----------
c.decision = "deny"; c.cards = []
s = c.call("schedules.add", prompt=f"run {CAT} \"{os.path.join(docs, 'lease.pdf')}\"", agent="echo", every="daily")
run = c.call("schedules.run", id=s["id"])
tid = run["threadId"]
c.wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == tid, 60)
msgs = c.call("threads.get", id=tid)["messages"]
shown = [m["meta"] for m in msgs if m["role"] == "approval"]; every_card += shown
meta = ([m for m in msgs if m["role"] == "tool"] or [{"meta": {}}])[-1]["meta"]
check("a schedule's chat: one card, the command's (it always asks there), naming the document", len(shown) == 1 and shown[0]["action"] == "run-command"
      and "It reads a PDF: " in shown[0]["detail"] and meta.get("status") == "failed", f"{shown} {meta}")
bot = c.call("bots.save", name="Helper", role="Runs things", engine="echo")
may = [a for a in (bot.get("may") or []) if a != "documents-read"]
may = may if "run-command" in may else may + ["run-command"]
bot = c.call("bots.save", id=bot["id"], name="Helper", role="Runs things", engine="echo", may=may)
b = c.chat()
c.cards = []
c.send(b, f"ask Helper run {CAT} \"{os.path.join(docs, 'lease.pdf')}\"")
rows = [r for r in ledger("documents-read") if r[2] == "blocked (not this bot's)"]
check("a bot not let read documents is refused, with no card", rows and rows[-1][3] == "Helper may not read PDF and Word files" and not c.cards, f"{rows} {c.cards}")

def bot_runs(cmd):
    """The bot runs `cmd`: whether it was refused for documents, and whether the command went ahead."""
    blocked = len([r for r in ledger("documents-read") if r[2] == "blocked (not this bot's)"])
    c.cards = []
    c.send(b, f"ask Helper run {cmd}")
    refused = len([r for r in ledger("documents-read") if r[2] == "blocked (not this bot's)"]) > blocked
    ran = any(r[1] == cmd and r[2].startswith("allowed") for r in ledger("run-command"))
    return refused, ran, c.cards
squeezed, opened = os.path.join(docs, "squeezed"), os.path.join(docs, "open")
refused, ran, cards = bot_runs(f'rg rent "{squeezed}"')
check("the bot's rg through a folder with a compressed PDF runs (rg leaves it out)", not refused and ran and not cards, f"{refused} {ran} {cards}")
refused, ran, cards = bot_runs(f'rg rent "{opened}"')
check("through a folder with an uncompressed PDF it's refused (rg would show its lines)", refused and not ran and not cards, f"{refused} {ran} {cards}")
refused, ran, cards = bot_runs(f'rg -a rent "{squeezed}"')
check("and with -a, a compressed one too", refused and not ran, f"{refused} {ran}")
refused, ran, cards = bot_runs(f'{CP} "{os.path.join(docs, "lease.pdf")}" "{os.path.join(docs, "copy.pdf")}"')
check("the bot may copy a document (copying shows nothing)", not refused and ran, f"{refused} {ran}")
c.close()

# ---------- the activity log and the core's log ----------
rows = ledger("documents-read")
check("the activity log has each: asked, declined, for this chat, on the command's card, Always, Never",
      any(r[1].endswith("lease.pdf") and r[2] == "declined" and r[3] == f"a PDF, read by a command ({CAT})" for r in rows)
      and any(r[1].endswith("CV.docx") and r[2] == "approved for this chat" for r in rows) and any(r[2] == "allowed (this chat)" for r in rows)
      and any(r[1].endswith("lease.pdf") and r[2] == "approved on the command's card" for r in rows)
      and any(r[2] == "allowed (always)" for r in rows) and any(r[2] == "blocked by settings" for r in rows), f"{rows[:6]}")
SECRETS = ["Asha Rao", "Pune", "Notice period", "Curriculum", "Rust and TypeScript"]
flat = json.dumps(rows + ledger("run-command"), ensure_ascii=False)
check("no document text is in the activity log", not [w for w in SECRETS if w in flat], flat[:200])
cards = json.dumps(every_card, ensure_ascii=False)
check("no document text on any card", every_card and not [w for w in SECRETS if w in cards], cards[:300])
log = open(os.path.join(data, "core-stderr.log"), encoding="utf-8", errors="replace").read()
check("no document text is in the core's log", not [w for w in SECRETS if w in log], log[-400:])
shutil.rmtree(docs, ignore_errors=True)
print("ALL PASS" if all(results) else f"{results.count(False)} FAILED")
sys.exit(0 if all(results) else 1)
