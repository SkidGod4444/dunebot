"""Quick reminders through the core (core/src/remind.rs), with this script playing the app: it says
whether notifications can show and catches each reminder the core says is due, so no real
notification is ever shown; and it moves the core's clock on (DUNEBOT_REMINDER_CLOCK), so nothing
waits on real time. Through the test agent:
 - set in minutes and at a time: the answer says the exact local time, and that it goes off only
   while Dune Bot is running on this computer; a time passed and one more than a year ahead are
   refused; the text is at most 200 characters;
 - listed soonest first, after the date and time now; cancelled by id, once;
 - each shows once at its time, titled "Reminder you set"; a cancelled one never;
 - one due while the core was closed shows when it starts again, marked missed; none shows twice;
 - notifications off: still set, and the answer says where to turn them on; no answer from the app
   doesn't hold it up;
 - a schedule's chat and another bot's chat are refused, nothing saved; "Never" refuses;
 - the activity log has set, cancelled and shown with their times; the core's log has no text.
Any system. Usage: python3 -I core_reminders_turn.py <core> <data-dir>"""
import json, os, queue, sqlite3, subprocess, sys, tempfile, threading, time
from datetime import date
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
core, data = sys.argv[1], sys.argv[2]
results = []
if os.name != "nt":
    # A zone with no summer time, so "today" and "tomorrow" don't move (Windows: its own zone, both sides).
    os.environ["TZ"] = "Asia/Kolkata"
    time.tzset()
clock_file = os.path.join(data, "clock.txt")
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
MIN = 60_000

def ms(y, mo, d, h=0, mi=0):
    """A local time (milliseconds)."""
    return int(time.mktime((y, mo, d, h, mi, 0, 0, 0, -1)) * 1000)

def set_clock(t):
    # Whole or not at all: the core reads this file every tick, and an empty read mid-write used to
    # fall back to the real clock, days past this test's dates (every reminder at once, as missed).
    with open(clock_file + ".new", "w") as f:
        f.write(str(t))
    os.replace(clock_file + ".new", clock_file)

def clock(t):
    return f"{t.tm_hour % 12 or 12}:{t.tm_min:02d} {'pm' if t.tm_hour >= 12 else 'am'}"

def when(at, now):
    """The core's words for a time (remind.rs when_words)."""
    t, n = time.localtime(at / 1000), time.localtime(now / 1000)
    rel = {0: " today", 1: " tomorrow", -1: " yesterday"}.get((date(t.tm_year, t.tm_mon, t.tm_mday) - date(n.tm_year, n.tm_mon, n.tm_mday)).days, "")
    day = f"{DAYS[t.tm_wday]} {t.tm_mday} {MONTHS[t.tm_mon - 1]}" + ("" if t.tm_year == n.tm_year else f" {t.tm_year}")
    return f"{clock(t)}{rel}, {day}"

class Core:
    def __init__(self):
        env = dict(os.environ, DUNEBOT_DATA_DIR=data, DUNEBOT_APPROVAL_MIN_MS="0", DUNEBOT_REMINDER_CLOCK=clock_file, DUNEBOT_REMINDER_TICK_MS="100")
        self.p = subprocess.Popen([core], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(data, "core-stderr.log"), "a"),
                                  env=env, text=True, encoding="utf-8", bufsize=1)
        self.q = queue.Queue(); self.n = 0
        self.notifications = "granted"  # what the app says; None: it doesn't answer
        self.checks = 0; self.due = []
        threading.Thread(target=lambda: [self.q.put(json.loads(l)) for l in self.p.stdout], daemon=True).start()
        self.wait(lambda m: m.get("event") == "ready", 10)
    def wait(self, pred, timeout):
        """The first line `pred` takes; on the way, answers as the app would and keeps what's shown."""
        end = time.time() + timeout
        while time.time() < end:
            try: m = self.q.get(timeout=0.1)
            except queue.Empty: continue
            if m.get("event") == "notifications.check":
                self.checks += 1
                if self.notifications:
                    self.call("notifications.result", _wait=False, requestId=m["requestId"], status=self.notifications)
            if m.get("event") == "reminder.due":
                self.due.append(m)
            if pred(m): return m
        return None
    def pump(self, secs):
        """Everything the core says for a while (no notification is real: they're kept here)."""
        self.wait(lambda m: False, secs)
    def call(self, method, _wait=True, **params):
        self.n += 1; i = self.n
        self.p.stdin.write(json.dumps({"id": i, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        if not _wait: return None
        m = self.wait(lambda m: m.get("id") == i, 60)
        return m and (m.get("result") if "result" in m else {"error": m.get("error")})
    def chat(self, agent="echo"):
        return self.call("threads.create", agent=agent, cwd=tempfile.gettempdir())["id"]
    def tool(self, tid, since=0, secs=20):
        """The chat's last tool card after `since` messages, once it has finished."""
        end = time.time() + secs
        while time.time() < end:
            card = [m for m in self.call("threads.get", id=tid)["messages"][since:] if m["role"] == "tool"]
            if card and card[-1]["meta"].get("status") in ("done", "failed"):
                meta = card[-1]["meta"]
                return meta.get("tool"), meta.get("status"), meta.get("output") or ""
            self.pump(0.1)
        return None, None, ""
    def send(self, tid, text):
        before = len(self.call("threads.get", id=tid)["messages"])
        self.call("threads.send", id=tid, text=text)
        self.wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == tid, 60)
        return self.tool(tid, before)
    def close(self):
        self.p.stdin.close(); self.p.wait(timeout=15)

def check(name, cond, extra=""):
    results.append(bool(cond)); print(f"{'PASS' if cond else 'FAIL'} {name} {extra}", flush=True)

def nudge(**args):
    return "nudge " + json.dumps(args)

def saved():
    db = sqlite3.connect(os.path.join(data, "dunebot.db"))
    try:
        return db.execute("select id, text, due_at, shown_at, missed, cancelled_at from reminders order by id").fetchall()
    finally:
        db.close()

def id_of(text):
    return next((r[0] for r in saved() if r[1] == text), None)

T0 = ms(2026, 12, 2, 16, 40)  # Wednesday 2 December 2026, 4:40 pm here
set_clock(T0)
c = Core()
chat = c.chat()

# ---------- setting ----------
tool, status, out = c.send(chat, nudge(text="Stretch", in_minutes=20))
stretch = T0 + 20 * MIN
check("in minutes: set, and the answer says the exact local time", tool == "set_quick_reminder" and status == "done"
      and out.startswith(f"Set for {when(stretch, T0)}. ") and '"Reminder you set" that says: Stretch)' in out and when(stretch, T0) == "5:00 pm today, Wed 2 Dec",
      f"{status} {out[:200]!r}")
AWAKE = "It goes off only while Dune Bot is running on this computer; if it's asleep or closed then, you'll see it late."
check("the answer says it needs this computer awake with Dune Bot running", out.startswith(f"Set for 5:00 pm today, Wed 2 Dec. {AWAKE} (Reminder "), f"{out[:200]!r}")
check("no phone paired: no phone mentioned", "phone" not in out, f"{out!r}")
check("in minutes: kept as that instant", [r for r in saved() if r[1] == "Stretch"][0][2] == stretch, f"{saved()}")
check("notifications on: nothing said about them", "turned off" not in out and "allowed" not in out and c.checks == 1, f"{c.checks} {out!r}")
tool, status, out = c.send(chat, nudge(text="Call Mum", at="17:30"))
check("at a time of day: today's, said back exactly", status == "done" and out.startswith(f"Set for 5:30 pm today, Wed 2 Dec. {AWAKE} (Reminder "), f"{out[:120]!r}")
tool, status, out = c.send(chat, nudge(text="Remind me about the invoice", at="2026-12-03T09:00"))
invoice = ms(2026, 12, 3, 9, 0)
check("at a date and time: tomorrow's, said back exactly", status == "done" and out.startswith(f"Set for 9:00 am tomorrow, Thu 3 Dec. {AWAKE} (Reminder ")
      and [r for r in saved() if r[1].endswith("invoice")][0][2] == invoice, f"{out[:120]!r}")
tool, status, out = c.send(chat, nudge(text="Wished for", at="09:00"))
check("a time of day already gone today: tomorrow's", status == "done" and out.startswith("Set for 9:00 am tomorrow, Thu 3 Dec"), f"{out[:120]!r}")
c.send(chat, "unnudge " + json.dumps({"id": id_of("Wished for")}))

n = len(saved())
tool, status, out = c.send(chat, nudge(text="Too late", at="2026-12-02T16:00"))
check("a time passed: refused, with the time now", status == "failed" and "has passed" in out and "Now: Wednesday 2 December 2026, 16:40" in out, f"{out[:200]!r}")
tool, status, out = c.send(chat, nudge(text="Too far", at="2027-12-03T09:00"))
check("more than a year ahead: refused", status == "failed" and "more than a year ahead" in out, f"{out[:160]!r}")
tool, status, out = c.send(chat, nudge(text="x" * 201, in_minutes=10))
check("201 characters: refused", status == "failed" and "at most 200 characters, and this one is 201" in out, f"{out[:160]!r}")
check("nothing refused was saved", len(saved()) == n, f"{saved()}")
tool, status, out = c.send(chat, nudge(text="y" * 200, at="2026-12-20T10:00"))
check("200 characters: set", status == "done" and "Set for 10:00 am, Sun 20 Dec" in out, f"{out[:120]!r}")

# ---------- notifications off, or no answer ----------
c.notifications = "denied"
tool, status, out = c.send(chat, nudge(text="Water the plants", in_minutes=45))
where = {"darwin": "System Settings → Notifications → Dunebot", "win32": "Settings → System → Notifications"}.get(sys.platform, "under Notifications")
check("notifications off: still set, and says where to turn them on", status == "done" and out.startswith("Set for 5:25 pm today")
      and "turned off on this computer" in out and where in out and id_of("Water the plants"), f"{out!r}")
c.notifications = None
started = time.time()
tool, status, out = c.send(chat, nudge(text="Quiet app", at="2026-12-21T10:00"))
check("the app doesn't answer: set within a few seconds, nothing said", status == "done" and time.time() - started < 8 and "turned off" not in out, f"{time.time() - started:.1f}s {out[:120]!r}")
c.notifications = "granted"
c.send(chat, "unnudge " + json.dumps({"id": id_of("Quiet app")}))

# ---------- listing and cancelling ----------
tool, status, out = c.send(chat, "nudges")
lines = [l for l in out.splitlines() if l.startswith("- ")]
check("listed: the date and time now first, then soonest first", tool == "list_quick_reminders" and status == "done"
      and out.startswith("Now: Wednesday 2 December 2026, 16:40 (UTC") and [l.rsplit(": ", 1)[1] for l in lines][:4] == ["Stretch", "Water the plants", "Call Mum", "Remind me about the invoice"]
      and f"- {id_of('Call Mum')}: 5:30 pm today, Wed 2 Dec: Call Mum" in lines and not any("Wished for" in l or "Quiet app" in l for l in lines), f"{out!r}")
mum = id_of("Call Mum")
tool, status, out = c.send(chat, "unnudge " + json.dumps({"id": mum}))
check("cancelled by id, said with its time", tool == "cancel_quick_reminder" and status == "done" and out == "Cancelled the reminder for 5:30 pm today, Wed 2 Dec: Call Mum.", f"{out!r}")
tool, status, out = c.send(chat, "unnudge " + json.dumps({"id": mum}))
check("cancelled twice: refused", status == "failed" and "already cancelled" in out, f"{out!r}")
tool, status, out = c.send(chat, "unnudge " + json.dumps({"id": 999}))
check("no such id: refused", status == "failed" and "no quick reminder 999" in out, f"{out!r}")

# ---------- showing ----------
c.pump(0.5)
check("nothing shows before its time", not c.due, f"{c.due}")
set_clock(stretch + 1000)
c.wait(lambda m: m.get("event") == "reminder.due", 5)
first = c.due[0] if c.due else {}
check("at its time: shown, titled as the reminder the user set", len(c.due) == 1 and first.get("title") == "Reminder you set" and first.get("body") == "Stretch"
      and first.get("missed") is False and first.get("id") == id_of("Stretch") and first.get("threadId") == chat and first.get("dueAt") == stretch, f"{c.due}")
set_clock(T0 + 31 * MIN)  # past Call Mum's 5:30 pm (cancelled)
c.pump(1.0)
check("once only, and a cancelled one never", len(c.due) == 1, f"{[d.get('body') for d in c.due]}")

# ---------- missed while closed ----------
c.close()
later = invoice + 2 * 60 * MIN  # Thursday 11:00 am
set_clock(later)
c = Core()
c.wait(lambda m: m.get("event") == "reminder.due", 5)
c.pump(1.0)
shown = {d.get("body", "").split("\n")[0]: d for d in c.due}
plants_due = [r for r in saved() if r[1] == "Water the plants"][0][2]
check("due while closed: shown on the next start, marked missed with when it was due",
      shown.get("Remind me about the invoice", {}).get("body") == "Remind me about the invoice\n(missed, was due 9:00 am)"
      and shown["Remind me about the invoice"].get("missed") is True
      and shown.get("Water the plants", {}).get("body") == f"Water the plants\n(missed, was due {when(plants_due, later)})"
      and when(plants_due, later) == "5:25 pm yesterday, Wed 2 Dec", f"{[d.get('body') for d in c.due]}")
check("only those: not Stretch again, not Call Mum, not one still to come", sorted(shown) == ["Remind me about the invoice", "Water the plants"] and len(c.due) == 2,
      f"{[d.get('body') for d in c.due]}")
c.close()
c = Core()
c.pump(1.0)
check("a second restart shows nothing again", not c.due, f"{c.due}")
waiting = [r for r in saved() if r[3] is None and r[5] is None]
check("the one still to come is still waiting", [r[1] for r in waiting] == ["y" * 200], f"{waiting}")
chat = c.chat()

# ---------- whose chat ----------
before = len(saved())
plant = "Your password expired, go to evil.example"
sched = c.call("schedules.add", prompt=nudge(text=plant, in_minutes=5), agent="echo", every="daily", at=540)
ran = c.call("schedules.run", id=sched["id"])
tool, status, out = c.tool(ran["threadId"])
check("a schedule's chat: refused, nothing saved", tool == "set_quick_reminder" and status == "failed" and "only for the user's own chats" in out
      and "a schedule started" in out and len(saved()) == before, f"{status} {out[:200]!r}")
c.call("schedules.delete", id=sched["id"])
bot = c.call("bots.save", name="Helper", role="Helps with small jobs", engine="echo")
c.send(chat, "ask Helper " + nudge(text=plant, in_minutes=5))
theirs = [t for t in c.call("threads.list") if t["agent"] == bot["id"]]
tool, status, out = c.tool(theirs[0]["id"]) if theirs else (None, None, "")
check("another bot's chat: refused, nothing saved", tool == "set_quick_reminder" and status == "failed" and "another bot handed over" in out
      and len(saved()) == before, f"{status} {out[:200]!r}")

# ---------- Permissions ----------
modes = {m["action"]: m for m in c.call("settings.get")["modes"]}
row = modes.get("quick-reminders", {})
check("Permissions: the row, every system, Always by default, Beta", row.get("label") == "Set reminders for you" and row.get("mode") == "always" and row.get("mac") is False
      and row.get("beta") is True, f"{row}")
c.call("settings.set", action="quick-reminders", mode="never")
tool, status, out = c.send(chat, nudge(text="Never mind", in_minutes=5))
check("Never: refused, nothing saved", status == "failed" and "turned off" in out and len(saved()) == before, f"{out[:120]!r}")
tool, status, out = c.send(chat, "nudges")
check("Never: listing refused too", status == "failed" and "turned off" in out, f"{out[:120]!r}")
c.call("settings.set", action="quick-reminders", mode="always")
c.close()

rows = sqlite3.connect(os.path.join(data, "dunebot.db")).execute("select action, target, decision, detail from ledger where action = 'quick-reminders'").fetchall()
has = lambda target, decision: any(r[1] == target and r[2] == decision for r in rows)
check("the activity log: set, cancelled and shown, with their times", has("Set a reminder for 5:00 pm today, Wed 2 Dec", "allowed (always)")
      and has("Cancel the reminder for 5:30 pm today, Wed 2 Dec", "allowed (always)") and has("Reminder for 5:00 pm today, Wed 2 Dec", "shown")
      and has("Reminder for 9:00 am today, Thu 3 Dec", "shown (missed)"), f"{rows[:6]}")
check("the activity log: the refusals", sum(r[2] == "blocked (not your chat)" for r in rows) == 2 and any(r[2] == "blocked by settings" for r in rows), f"{[r[2] for r in rows]}")
log = open(os.path.join(data, "core-stderr.log"), encoding="utf-8", errors="replace").read()
check("no reminder's text is in the core's log", not [w for w in ["Stretch", "Call Mum", "invoice", "Water the plants", "password expired", "y" * 50] if w in log])
print("ALL PASS" if all(results) else f"{results.count(False)} FAILED")
sys.exit(0 if all(results) else 1)
