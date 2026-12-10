// Settings › Account with Hope's server, from a made-up answer (HOPE_SNAPSHOT_ACCOUNT, read by
// main.mjs in snapshot mode): the plans, their buttons and what they say. Nothing is opened.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const end = Date.now() + 5000;
  while (Date.now() < end && !dm.get().modes.length) await sleep(100);
  dm.set({ view: "settings" });
  const until = Date.now() + 12000;
  let row;
  while (Date.now() < until && !(row = [...document.querySelectorAll("span")].find((s) => s.textContent === "Hope account"))) await sleep(100);
  if (!row) return { found: false };
  const card = row.closest(".rounded-2xl");
  const settled = Date.now() + 5000;
  while (Date.now() < settled && /Checking your plan/.test(card.textContent)) await sleep(50);
  card.scrollIntoView({ block: "start" });
  await sleep(300);
  return { found: true, buttons: [...card.querySelectorAll("button")].map((b) => b.textContent.trim()), text: card.textContent };
})();
