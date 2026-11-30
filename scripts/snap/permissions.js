// The Permissions page: commands on Auto (the default), with what Auto means under them. Apple
// Notes' and Mail's rows only on a Mac (core/src/macapps).
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const end = Date.now() + 5000;
  while (Date.now() < end && !dm.get().modes.length) await sleep(100);
  dm.set({ view: "permissions" });
  await sleep(300);
  const rows = [...document.querySelectorAll("span")].map((s) => s.textContent);
  return {
    platform: window.dunebot.platform,
    notesRead: rows.includes("Read your notes"),
    notesWrite: rows.includes("Create notes"),
    mailRead: rows.includes("Read your Mail"),
    mailDraft: rows.includes("Draft emails in Mail"),
  };
})();
