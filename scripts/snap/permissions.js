// The Permissions page: commands on Auto (the default), with what Auto means under them. Apple
// Notes', Mail's, Messages', Calendar's and Reminders' rows only on a Mac (core/src/macapps);
// Messages' explains itself and its Full Disk Access while off.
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
    messagesRead: rows.includes("Read your Messages"),
    messagesExplained: [...document.querySelectorAll("button")].some((b) => b.textContent === "Open Full Disk Access"),
    calendarRead: rows.includes("Read your Apple Calendar"),
    calendarWrite: rows.includes("Add events to Apple Calendar"),
    remindersRead: rows.includes("Read your Reminders"),
    remindersWrite: rows.includes("Add reminders"),
    shortcutsRead: rows.includes("See your Shortcuts"),
    shortcutsRun: rows.includes("Run your Shortcuts"),
    browserRead: rows.includes("Read your browser's front tab"),
    quickReminders: rows.includes("Set reminders for you"),
  };
})();
