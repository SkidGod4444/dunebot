// One real run of the user's own test shortcut "Dune Bot test" through the app's core, with the
// test agent (run by scripts/check_shortcuts.mjs, only after the user made that shortcut and said
// yes; never by the snapshots). Its card is allowed here, and only a card for that shortcut. Hands
// back Dune Bot's own answers about it (the shortcut gives back the text it was given), email
// addresses masked; other shortcuts' names never leave the page. The page is blanked first.
(async () => {
  const call = window.dunebot.call;
  const NAME = "Dune Bot test";
  const INPUT = "hello from Dune Bot";
  const mask = (s) => String(s ?? "").replace(/[^\s@()"]+@[^\s@()"]+/g, "<email>");
  const t = await call("threads.create", { agent: "echo", cwd: "~" });
  const cards = [];
  const offCards = window.dunebot.onEvent((m) => {
    if (m.event !== "approval.request" || m.threadId !== t.id) return;
    const ours = (m.target ?? "").startsWith(`Shortcuts: run "${NAME}"`);
    cards.push(ours ? m.target : "(another card, declined)");
    call("approvals.respond", { id: m.approvalId, decision: ours ? "once" : "deny" });
  });
  const ended = () =>
    new Promise((resolve) => {
      const timer = setTimeout(() => (off(), resolve("timeout")), 200000);
      const off = window.dunebot.onEvent((m) => {
        if (m.event === "turn.ended" && m.threadId === t.id) {
          clearTimeout(timer);
          off();
          resolve(m.status);
        }
      });
    });
  const steps = [];
  const texts = [
    ["named", "which shortcuts do I have?"],
    ["list", `shs ${JSON.stringify({ query: NAME })}`],
    ["run", `runsh ${JSON.stringify({ name: NAME, input: INPUT })}`],
  ];
  for (const [step, text] of texts) {
    const done = ended();
    const started = Date.now();
    await call("threads.send", { id: t.id, text });
    await done;
    const tool = (await call("threads.get", { id: t.id })).messages.filter((m) => m.role === "tool").at(-1);
    const out = String(tool?.meta?.output ?? "");
    // The list: its count line and the test shortcut's own line only.
    const lines =
      step === "named" ? [] : step === "list" ? out.split("\n").filter((l) => /^\d+ of the user's \d+ shortcuts/.test(l) || l.startsWith(`- ${NAME}`)) : [mask(out.slice(0, 600))];
    steps.push({ step, result: step === "named" ? null : tool?.meta?.status, secs: Math.round((Date.now() - started) / 100) / 10, echoed: out.includes(INPUT), lines });
  }
  offCards();
  const ledger = await call("ledger.list", { limit: 20 }).catch(() => null);
  document.body.innerHTML = "";
  return { cards, steps, ledger: Array.isArray(ledger?.rows ?? ledger) ? (ledger.rows ?? ledger).filter((r) => String(r.action ?? "").startsWith("shortcuts-")).map((r) => r.decision) : null };
})();
