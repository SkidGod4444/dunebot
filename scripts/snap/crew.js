// Your agents on the screen's edge: the main agent and five others (made-up names) in every state,
// one of them idle (so not there), and the pointer over the one waiting for an OK, for its name.
// Measures: who's drawn and in what state, the name inside the window, the characters on the edge,
// and that nothing an agent said is on the page (only names and states).
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const t = (n, title, state, extra = {}) => ({
    id: `crew${n}`, title, agent: "claude", cwd: "~", createdAt: n, updatedAt: 0, preview: "SAID-SOMETHING-PRIVATE", state, overall: state, ...extra,
  });
  dm.set({
    ready: true,
    busy: {},
    waiting: {},
    threads: [
      t(1, "Main", "idle", { main: true }),
      t(2, "Inbox sweep", "working"),
      t(3, "Trip planner", "needs-you"),
      t(4, "Weekly report", "done"),
      t(5, "Photo cleanup", "failed"),
      t(6, "Quiet one", "idle"),
    ],
  });
  await sleep(900);
  const mates = () => [...document.querySelectorAll(".dm-crew-mate")];
  const waiting = mates().find((b) => b.dataset.state === "needs-you");
  // What the pointer arriving over it sends (React's onPointerEnter listens for it).
  waiting?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, relatedTarget: null }));
  await sleep(700);
  const name = document.querySelector(".dm-crew-name")?.getBoundingClientRect();
  const boxes = mates().map((b) => b.getBoundingClientRect());
  const edge = document.querySelector(".dm-crew")?.getAttribute("data-edge");
  return {
    found: mates().length > 0,
    states: mates().map((b) => b.dataset.state),
    labels: mates().map((b) => b.getAttribute("aria-label")),
    named: document.querySelector(".dm-crew-name")?.textContent ?? "",
    nameInside: !!name && name.left >= 0 && name.right <= innerWidth + 0.5 && name.top >= 0 && name.bottom <= innerHeight + 0.5,
    onEdge: boxes.every((r) => (edge === "left" ? r.left <= 12 : innerWidth - r.right <= 12)),
    said: document.body.innerText.includes("SAID-SOMETHING-PRIVATE") || document.body.innerHTML.includes("SAID-SOMETHING-PRIVATE"),
    window: { width: innerWidth, height: innerHeight },
  };
})();
