// Dune Bot keeps its log in a file (here DUNEBOT_LOG_DIR, a test folder): the app's lines and the
// core's. A turn of the test agent that crashes on purpose makes the core say so.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const t = await window.dunebot.call("threads.create", { agent: "echo", cwd: "~" });
  dm.caption({ threadId: t.id, side: "below", align: "left", speak: false });
  await dm.send(t.id, "crash now", true);
  let end = Date.now() + 3000;
  while (Date.now() < end && !dm.get().busy[t.id]) await sleep(20);
  end = Date.now() + 15000;
  while (Date.now() < end && dm.get().busy[t.id]) await sleep(100);
  // Drawn once the card shows the agent's last words: a turn this short can end before they're on
  // screen, and the picture is compared with another run's (the packaged app's).
  end = Date.now() + 5000;
  while (Date.now() < end && !document.body.textContent.includes("About to crash.")) await sleep(50);
  const shown = document.body.textContent.includes("About to crash.");
  // A short answer fades 4 s after its turn ends (Caption.tsx), and the picture is taken a while
  // after this script ends, later on a slower run. So the pointer rests on the card, as in
  // caption-hover.js: a card under the pointer stays, with its buttons under the words.
  const card = () => document.querySelector(".dm-caption");
  const buttons = () => card()?.querySelectorAll("[data-caption-row] button").length ?? 0;
  end = Date.now() + 2000;
  while (Date.now() < end && !buttons()) {
    card()?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: null }));
    await sleep(100);
  }
  // Still there once an unheld card would have faded.
  await sleep(4500);
  const el = card();
  const held = !!el && buttons() > 0 && getComputedStyle(el).opacity === "1";
  return { ended: !dm.get().busy[t.id], shown, held };
})();
