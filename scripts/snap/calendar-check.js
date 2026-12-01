// One real read of Apple Calendar and Reminders through the app's core, with the test agent (run by
// scripts/check_calendar.mjs, never by the snapshots).
// Hands back counts and shapes only: never what an event or reminder says. The page is blanked
// before the picture is taken.
(async () => {
  const call = window.dunebot.call;
  const t = await call("threads.create", { agent: "echo", cwd: "~" });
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
  const day = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const steps = [];
  const texts = [
    "what's on my calendar this week, and my to-do list?",
    `evts {"from":"${day(0)}","to":"${day(6)}"}`,
    `evts {"from":"${day(0)}"}`,
    "rems {}",
    'rems {"completed":true}',
  ];
  for (const text of texts) {
    const done = ended();
    const started = Date.now();
    await call("threads.send", { id: t.id, text });
    const status = await done;
    const tool = (await call("threads.get", { id: t.id })).messages.filter((m) => m.role === "tool").at(-1);
    const out = String(tool?.meta?.output ?? "");
    const header = out.match(/\n(Events|Reminders)[^\n]*?\((\d+) of (\d+\+?)\)/);
    steps.push({
      step: text.split(" ")[0],
      status,
      secs: Math.round((Date.now() - started) / 100) / 10,
      tool: text.startsWith("what") ? null : tool?.meta?.tool,
      result: text.startsWith("what") ? null : tool?.meta?.status,
      fenced: out.startsWith("[From the user's ") && out.trimEnd().endsWith("data]"),
      nowLine: /\nNow: [A-Z][a-z]+day \d+ [A-Z][a-z]+ \d{4}, \d\d:\d\d \(UTC[+-]\d\d:\d\d\)\./.test(out),
      shown: header ? `${header[2]} of ${header[3]}` : null,
      items: (out.match(/\n- /g) ?? []).length,
      repeats: (out.match(/; repeats/g) ?? []).length,
      allDay: (out.match(/\(all day\)/g) ?? []).length,
      overdue: (out.match(/; overdue/g) ?? []).length,
      withNotes: (out.match(/\n {2}Notes: /g) ?? []).length,
      calendarsLine: /\n\nCalendars: /.test(out),
      readOnly: (out.match(/; read-only\)/g) ?? []).length,
      listsLine: /\n\nLists: /.test(out),
      none: /\nNo (events|reminders)/.test(out),
      // Dune Bot's own refusals only (never text from the calendar).
      error: tool?.meta?.status === "failed" ? out.slice(0, 200) : undefined,
    });
  }
  document.body.innerHTML = "";
  return { steps };
})();
