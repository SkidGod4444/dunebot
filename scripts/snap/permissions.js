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
  // "Beta" pills: the rows that show one, against the rows the core marks beta (and are drawn here:
  // not an account's, and a Mac row only on a Mac). Then one row marked beta for a moment, so the
  // pill is drawn even while no feature is beta.
  const pilled = () => [...document.querySelectorAll("[data-permission-rows] span")].filter((s) => s.textContent === "Beta").map((s) => s.previousElementSibling?.textContent);
  const drawn = (r) => !(r.mac && window.dunebot.platform !== "darwin") && rows.includes(r.label);
  const beta = { want: dm.get().modes.filter((r) => r.beta && drawn(r)).map((r) => r.label).sort(), got: pilled().sort() };
  const real = dm.get().modes;
  dm.set({ modes: real.map((r) => (r.action === "read-file" ? { ...r, beta: true } : r)) });
  await sleep(200);
  beta.forced = pilled().sort();
  beta.note = [...document.querySelectorAll("p")].some((p) => p.textContent === "Beta: new, and so far tried only on test machines.");
  dm.set({ modes: real });
  await sleep(200);
  beta.after = pilled();
  return {
    beta,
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
    clipboardRead: rows.includes("Read your clipboard"),
    clipboardWrite: rows.includes("Copy to your clipboard"),
    quickReminders: rows.includes("Set reminders for you"),
    documentsRead: rows.includes("Read PDFs and Word files"),
    selectionRead: rows.includes("Read what you've selected"),
  };
})();
