// A real addition to Apple Calendar and Reminders through the app's core, with the test agent (run
// by scripts/check_calendar.mjs --add, only after the user said yes; never by the snapshots): one
// all-day event over two days and one reminder due in 3 minutes, both titled "Dune Bot test (delete
// me)", allowed on their cards here, then read back by that title. Hands back only Dune Bot's own
// answers about those two, email addresses masked. The page is blanked before the picture.
(async () => {
  const call = window.dunebot.call;
  const TITLE = "Dune Bot test (delete me)";
  // check_calendar.mjs --add=event: the event alone (set in the copy it runs).
  const ONLY = null;
  const mask = (s) => String(s ?? "").replace(/[^\s@()"]+@[^\s@()"]+/g, "<email>");
  const t = await call("threads.create", { agent: "echo", cwd: "~" });
  const cards = [];
  const offCards = window.dunebot.onEvent((m) => {
    if (m.event !== "approval.request" || m.threadId !== t.id) return;
    const ours = /^(Calendar: new event|Reminders: new reminder) in /.test(m.target ?? "");
    cards.push(mask(m.target));
    call("approvals.respond", { id: m.approvalId, decision: ours ? "once" : "deny" });
  });
  const ended = () =>
    new Promise((resolve) => {
      const timer = setTimeout(() => (off(), resolve("timeout")), 100000);
      const off = window.dunebot.onEvent((m) => {
        if (m.event === "turn.ended" && m.threadId === t.id) {
          clearTimeout(timer);
          off();
          resolve(m.status);
        }
      });
    });
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return ymd(d);
  };
  const soon = new Date(Date.now() + 3 * 60_000);
  const due = `${ymd(soon)}T${pad(soon.getHours())}:${pad(soon.getMinutes())}`;
  const steps = [];
  const texts = [
    ["named", "add a test event to my calendar and a test reminder"],
    ["event", `newevt ${JSON.stringify({ title: TITLE, start: day(2), end: day(3) })}`],
    ["reminder", `newrem ${JSON.stringify({ title: TITLE, due })}`],
    ["event back", `evts ${JSON.stringify({ from: day(2), to: day(3), query: "Dune Bot test (delete me)" })}`],
    ["reminder back", `rems ${JSON.stringify({ query: "Dune Bot test (delete me)" })}`],
  ];
  for (const [step, text] of texts.filter(([s]) => !ONLY || s === "named" || s.startsWith(ONLY))) {
    const done = ended();
    await call("threads.send", { id: t.id, text });
    const status = await done;
    const tool = (await call("threads.get", { id: t.id })).messages.filter((m) => m.role === "tool").at(-1);
    const out = String(tool?.meta?.output ?? "");
    // Reads: only the test items' own lines ("- …"; the query found nothing else, or they're dropped).
    const lines = step.endsWith("back") ? out.split("\n").filter((l) => l.startsWith("- ") && l.includes(TITLE)) : [out.slice(0, 300)];
    steps.push({ step, status, result: step === "named" ? null : tool?.meta?.status, lines: lines.map(mask) });
  }
  offCards();
  document.body.innerHTML = "";
  return { cards, due, days: [day(2), day(3)], steps };
})();
