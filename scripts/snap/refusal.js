// A start the Hope account refused (core/src/hope_gate.rs's hope.refused, set here as the store
// keeps it): the card in the main window, or the line in the bar, with the way to the account page.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const end = Date.now() + 5000;
  while (Date.now() < end && !dm.get().ready) await sleep(100);
  dm.set({ refusal: { kind: "no-voice", message: "Talking to Hope comes with Hope's AI. Start it in Settings › Account.", origin: "user" } });
  await sleep(400);
  const box = document.querySelector('[role="alert"]') ?? [...document.querySelectorAll('[role="status"]')].find((n) => /Hope's AI/.test(n.textContent));
  if (!box) return { found: false };
  return { found: true, buttons: [...box.querySelectorAll("button")].map((b) => b.textContent.trim() || b.getAttribute("aria-label")), text: box.textContent };
})();
