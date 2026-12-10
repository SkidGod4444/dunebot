// A draft belongs to its chat: typed in one chat, it isn't in the next chat's box, and it's there
// again on coming back. Drawn back in the first chat with its draft.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (pred, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await sleep(100); } return false; };
  // Once the page has started (store.ts boot), which ends by opening the newest chat.
  const started = await waitFor(() => dm.get().ready, 15000);
  // Each answer has ended before the next step: the list puts the chat updated last on top, and a
  // turn's end updates its chat (the preview becomes the answer). "busy" is no sign of it: right
  // after the question is sent, the turn hasn't started yet. On a slow run the first chat's answer
  // ended after the second chat's, and the picture had the two rows the other way round.
  const answered = (id) => (dm.get().threads.find((t) => t.id === id)?.preview ?? "").startsWith("Echo:");
  await dm.startChat("echo", null, "First chat");
  const a = dm.get().activeId;
  const firstAnswered = await waitFor(() => answered(a));
  await dm.startChat("echo", null, "Second chat");
  const b = dm.get().activeId;
  const secondAnswered = await waitFor(() => answered(b));
  const box = () => document.querySelector("textarea[aria-label^='Message']");
  await dm.openThread(a);
  await waitFor(() => !!box());
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setValue.call(box(), "Half a thought for the first chat");
  box().dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(150);
  await dm.openThread(b);
  await sleep(300);
  const inOther = box()?.value ?? null;
  await dm.openThread(a);
  await sleep(300);
  const open = [...document.querySelectorAll("[aria-current='page']")].map((e) => e.textContent).join(" | ");
  // The chats in the list, top first: the buttons with an agent's mascot in them (the chat's own name,
  // over the chat, is a button too, without one).
  const rows = [...document.querySelectorAll("button")]
    .filter((e) => e.querySelector(".hm-mascot"))
    .map((e) => e.textContent.match(/^(First chat|Second chat)/)?.[1])
    .filter(Boolean);
  return { started, answered: firstAnswered && secondAnswered, inOther, back: box()?.value ?? null, chats: a !== b, open, rows };
})();
