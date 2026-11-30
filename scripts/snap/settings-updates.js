// Settings › Updates: the switch for the daily new-version check, and the line once GitHub has named a
// newer version (set here as the app would save it: updates.latest 9.9.9). Off and back On, as a
// person would; a test run never asks GitHub (the app's log must have no "updates:" line).
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const end = Date.now() + 5000;
  while (Date.now() < end && !dm.get().modes.length) await sleep(100);
  dm.set({ view: "settings" });
  const until = Date.now() + 12000;
  let row;
  while (Date.now() < until && !(row = [...document.querySelectorAll("span")].find((s) => s.textContent === "Check for new versions"))) await sleep(100);
  if (!row) return { found: false };
  const card = row.closest(".rounded-2xl");
  const outLine = () => [...card.querySelectorAll("p")].find((p) => / is out\./.test(p.textContent));
  const before = { on: dm.get().prefs["updates.check"] !== "off", line: !!outLine() };
  await window.dunebot.call("prefs.set", { key: "updates.latest", value: "9.9.9" });
  const lineBy = Date.now() + 5000;
  while (Date.now() < lineBy && !outLine()) await sleep(50);
  const pick = async (label, want) => {
    [...card.querySelectorAll("button")].find((b) => b.textContent === label)?.click();
    const by = Date.now() + 5000;
    while (Date.now() < by && (dm.get().prefs["updates.check"] ?? "on") !== want) await sleep(50);
    return dm.get().prefs["updates.check"] ?? null;
  };
  const off = await pick("Off", "off");
  const on = await pick("On", "on");
  card.scrollIntoView({ block: "center" });
  await sleep(300);
  const line = outLine();
  return { found: true, before, off, on, line: line?.textContent ?? null, link: line?.querySelector("a")?.getAttribute("href") ?? null };
})();
