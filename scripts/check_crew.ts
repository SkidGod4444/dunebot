// The crew (your agents on the screen's edge): who's there, in what order, and where the window goes.
// `bun scripts/check_crew.ts`
(globalThis as any).window = { hope: { platform: "darwin", onEvent() {}, call: async () => ({}) } };
const { crewOf } = await import("../ui/src/crew-list");
const { mascotSvg, traitsOf } = await import("../ui/src/mascot/mascot");
const { placeCrew, slotAt, SIZE, REST, PAD, GAP, MORE, MAX, WIDE } = await import("../electron/crew-place.mjs");

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failed++;
};

let made = 0;
const agent = (id: string, state = "idle", extra: Record<string, unknown> = {}) => ({
  id, title: id.toUpperCase(), agent: "claude", cwd: "~", createdAt: ++made, updatedAt: 0, preview: "said something private",
  state, overall: state, ...extra,
}) as any;
const ids = (r: { shown: { id: string }[] }) => r.shown.map((m) => m.id);

// Who's there.
check("nobody yet: nobody", ids(crewOf([], {}, {})), []);
const main = agent("main", "idle", { main: true });
check("the main agent is always there", ids(crewOf([main, agent("a")], {}, {})), ["main"]);
check("idle agents aren't", ids(crewOf([agent("a"), agent("b")], {}, {})), []);
check("working, waiting, news: there", ids(crewOf([agent("w", "working"), agent("n", "needs-you"), agent("d", "done"), agent("f", "failed")], {}, {})), ["w", "n", "d", "f"]);
check("a bot's chat never gets its own", ids(crewOf([agent("lead", "idle", { overall: "needs-you" }), agent("ops", "needs-you", { parent: "lead" })], {}, {})), ["lead"]);
check("its bot needs you: shown on it", crewOf([agent("lead", "idle", { overall: "needs-you" })], {}, {}).shown[0].state, "needs-you");
check("a scheduled run never gets one", ids(crewOf([agent("run", "needs-you", { schedule: 3 })], {}, {})), []);
check("a turn starting here shows at once", ids(crewOf([agent("x")], { x: true }, {})), ["x"]);
check("a card here shows at once", crewOf([agent("x", "working")], { x: true }, { x: 1 }).shown[0].state, "needs-you");
check("only the name and state: no words of its own", Object.keys(crewOf([agent("x", "done")], {}, {}).shown[0]).sort(), ["engine", "id", "main", "state", "title"]);

// Order: the main agent first, then as made (nobody jumps about when states change).
const a = agent("a", "working"), b = agent("b", "done"), c = agent("c", "needs-you");
check("main first, then oldest first", ids(crewOf([c, b, a, main], {}, {})), ["main", "a", "b", "c"]);
check("a state change doesn't reorder", ids(crewOf([agent("a", "done", { createdAt: a.createdAt }), b, c, main], {}, {})), ["main", "a", "b", "c"]);

// Too many: the most pressing stay, "+N" counts the rest.
const many = ["w1", "w2", "w3", "d1", "n1", "f1"].map((id) => agent(id, id[0] === "w" ? "working" : id[0] === "d" ? "done" : id[0] === "n" ? "needs-you" : "failed"));
const r = crewOf([main, ...many], {}, {}, 5);
check("five at most, main included", r.shown.length, 5);
check("needs you and failed always kept", ["n1", "f1"].every((id) => ids(r).includes(id)), true);
check("the rest counted", r.more, 2);
check("done goes before working", ids(r).includes("d1"), false);

// Each character is its agent's own mascot (ui/src/mascot; scripts/check_mascot.ts checks it whole).
check("its mascot is the same every time", mascotSvg("abc", "working", { size: 48 }), mascotSvg("abc", "working", { size: 48 }));
const looks = new Set(["crew1", "crew2", "crew3", "crew4", "crew5"].map((id) => { const t = traitsOf(id); return `${t.shape} ${t.colour}`; }));
check("ids made one after another: five different mascots", looks.size, 5);
check("the main agent wears its sprout", mascotSvg("abc", "idle", { size: 48, main: true }).includes("hm-sprout"), true);

// Where the window goes: on the work area's edge, only as big as the characters.
const wa = { x: 0, y: 25, width: 1440, height: 875 };
const one = placeCrew(wa, 1, false, "right");
check("one character: just its size", [one.width, one.height], [SIZE + 2 * PAD, SIZE + 2 * PAD]);
check("on the right edge", one.x + one.width, wa.x + wa.width - 4);
check("a little below the middle", one.y + one.height / 2 > wa.y + wa.height / 2, true);
const left = placeCrew(wa, 1, false, "left");
check("or on the left", left.x, wa.x + 4);
const three = placeCrew(wa, 3, true, "right");
check("three and a +N: taller by them", three.height, 2 * PAD + 3 * SIZE + 2 * GAP + GAP + MORE);
check("never more than MAX tall", placeCrew(wa, 20, false).height, placeCrew(wa, MAX, false).height);
const wide = placeCrew(wa, 2, false, "right", true);
check("a name beside one: wider, inward", [wide.width, wide.x + wide.width], [WIDE, one.x + one.width]);
check("same top when it widens (the characters don't move)", wide.y, placeCrew(wa, 2, false, "right").y);
const short = { x: 1440, y: 0, width: 800, height: 200 }; // a short second screen, right of the first
const s = placeCrew(short, 5, true, "right");
check("a short screen: from its top", s.y >= short.y && s.y + s.height <= short.y + short.height + 1 || s.y === short.y + 4, true);
check("a screen to the right: on its edge", s.x + s.width, short.x + short.width - 4);

// Linux (X11): which character the pointer is on, from the window's bounds (no events reach it there).
const b3 = placeCrew(wa, 3, true, "right");
const mid = (i: number) => ({ x: b3.x + b3.width - PAD - SIZE / 2, y: b3.y + PAD + i * (SIZE + GAP) + SIZE / 2 });
check("on each character", [0, 1, 2].map((i) => slotAt(b3, mid(i), 3, true, "right")), [0, 1, 2]);
check("between two: none", slotAt(b3, { x: mid(0).x, y: b3.y + PAD + SIZE + GAP / 2 }, 3, true, "right"), null);
check("on the +N", slotAt(b3, { x: mid(0).x, y: b3.y + PAD + 3 * SIZE + 2 * GAP + GAP + MORE / 2 }, 3, true, "right"), "more");
check("beside the column (where the name shows): none", slotAt(placeCrew(wa, 3, true, "right", true), { x: b3.x - 40, y: mid(1).y }, 3, true, "right"), null);
const wideB = placeCrew(wa, 3, true, "right", true);
check("widened: the same characters at the same places", [0, 1, 2].map((i) => slotAt(wideB, mid(i), 3, true, "right")), [0, 1, 2]);
const l3 = placeCrew(wa, 2, false, "left");
check("left edge", slotAt(l3, { x: l3.x + PAD + SIZE / 2, y: l3.y + PAD + SIZE / 2 }, 2, false, "left"), 0);
check("above the column: none", slotAt(b3, { x: mid(0).x, y: b3.y + 2 }, 3, true, "right"), null);
// The main agent resting (idle): REST big in its slot's outer bottom corner; the others as before.
const corner = { x: b3.x + b3.width - PAD - REST / 2, y: b3.y + PAD + SIZE - REST / 2 };
check("resting: on its small drawing", slotAt(b3, corner, 3, true, "right", true), 0);
check("resting: the rest of its slot is empty", slotAt(b3, { x: b3.x + b3.width - PAD - 40, y: b3.y + PAD + 6 }, 3, true, "right", true), null);
check("resting: the next one as before", slotAt(b3, mid(1), 3, true, "right", true), 1);
const lr = placeCrew(wa, 1, false, "left");
check("resting, left edge: its outer corner is the left one", slotAt(lr, { x: lr.x + PAD + REST / 2, y: lr.y + PAD + SIZE - REST / 2 }, 1, false, "left", true), 0);

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
