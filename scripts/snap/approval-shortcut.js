// A Shortcuts run's card (a stand-in shortcuts command: scripts/shortcuts_standin.py). The input,
// on two lines, shows whole in the box under what's asked; there's no "for this chat" button (a run
// asks every time). Nothing is allowed: the card is only drawn.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (pred, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await sleep(100); } return false; };
  // (Not "run …": the test agent runs that as a command.)
  await dm.startChat("echo", null, "which shortcuts do I have?");
  const id = dm.get().activeId;
  await waitFor(() => (dm.get().messages[id] ?? []).some((m) => m.role === "assistant") && !dm.get().busy[id]);
  await dm.send(id, 'runsh {"name":"Echo back","input":"first line\\nsecond line"}');
  await waitFor(() => dm.get().waiting[id] > 0);
  await sleep(500);
  const card = document.querySelector("[data-approval-card]");
  if (!card) return { found: false };
  return {
    found: true,
    box: card.querySelector("pre")?.textContent ?? "",
    buttons: [...card.querySelectorAll("button")].map((b) => b.textContent.trim()),
    oneLine: card.querySelectorAll("p.truncate").length,
  };
})();
