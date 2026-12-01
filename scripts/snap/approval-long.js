// Cards for long text (a stand-in osascript: scripts/osascript_standin.py): a new note of several
// lines, then one whose only line is long. Each shows whole in the card's box under what's asked,
// not cut to one line. The first card is declined; nothing is allowed.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (pred, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await sleep(100); } return false; };
  const pending = (id) => (dm.get().messages[id] ?? []).find((m) => m.role === "approval" && m.meta.status === "pending");
  const box = () => {
    const card = document.querySelector("[data-approval-card]");
    return card ? { box: card.querySelector("pre")?.textContent ?? "", oneLine: card.querySelectorAll("p.truncate").length } : null;
  };
  const long = "Remember to ask the landlord about the leaking kitchen tap, the broken window latch and the parking permit renewal";
  await dm.startChat("echo", null, "newnote Shopping | milk\\neggs\\nbread");
  const id = dm.get().activeId;
  await waitFor(() => pending(id));
  await sleep(400);
  const lines = box();
  await window.dunebot.call("approvals.respond", { id: pending(id).meta.approvalId, decision: "deny" });
  await waitFor(() => !dm.get().busy[id]);
  await dm.send(id, `newnote ${long}`);
  await waitFor(() => pending(id));
  await sleep(400);
  return { lines, one: box(), long };
})();
