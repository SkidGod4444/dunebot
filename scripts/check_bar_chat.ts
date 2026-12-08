// The bar talks to the main agent: the same conversation however long it's quiet, until "Start
// fresh"; a deleted main agent is replaced (the core makes it: threads.main). And how each agent's
// state shows. `bun scripts/check_bar_chat.ts`
const asked: { method: string; params?: any }[] = [];
let mainId = "m1";
(globalThis as any).window = {
  dunebot: {
    platform: "darwin",
    onEvent() {},
    call: async (method: string, params?: any) => {
      asked.push({ method, params });
      if (method === "threads.main") return { id: mainId, title: "Main", agent: "claude", cwd: "~", createdAt: 0, updatedAt: 0, preview: "", main: true };
      if (method === "threads.get") return { thread: { id: params.id }, messages: [] };
      if (method === "prefs.set") return { prefs: { [params.key]: params.value } };
      return {};
    },
  },
};
const { sendFromBar, set, morePressing, shownState, pickMainEngine } = await import("../ui/src/store");

let failed = 0;
const check = (name: string, got: boolean, want: boolean) => {
  console.log(`${got === want ? "PASS" : "FAIL"} ${name}`);
  if (got !== want) failed++;
};
const sentTo = () => asked.filter((a) => a.method === "threads.send").at(-1)?.params?.id;

await sendFromBar("what's on my desktop?");
check("first question: to the main agent", sentTo() === "m1", true);
check("spoken: asked to keep it short", asked.filter((a) => a.method === "threads.send").at(-1)?.params?.spoken === true, true);
const old = Date.now() - 3_600_000;
set((s) => ({ threads: s.threads.map((t) => ({ ...t, updatedAt: old })) }));
await sendFromBar("and the biggest file?");
check("an hour later: the same agent", sentTo() === "m1", true);
check("never a new chat from the bar", asked.some((a) => a.method === "threads.create"), false);
// The bar showed another agent's card (bar:thread): a question still goes to the main agent.
set((s) => ({ threads: [...s.threads, { id: "other", title: "Ops", agent: "codex", cwd: "~", createdAt: 0, updatedAt: 0, preview: "" }], activeId: "other" }));
await sendFromBar("thanks");
check("another agent's card shown: still the main agent", sentTo() === "m1", true);
// Its engine picker is the main agent's: never another agent's whose card the bar shows. It moves
// the main agent (threads.engine: fresh there if it said anything), then new agents' engine too.
await pickMainEngine("codex");
const moved = asked.findIndex((a) => a.method === "threads.engine");
check("another engine: the main agent moved to it", moved >= 0 && asked[moved].params.id === "m1" && asked[moved].params.engine === "codex", true);
check("then the engine for new agents", asked.findIndex((a, i) => i > moved && a.method === "prefs.set" && a.params.key === "agent" && a.params.value === "codex") > moved, true);
check("never another agent moved or started fresh from here", asked.some((a) => (a.method === "threads.fresh" || a.method === "threads.engine") && a.params.id !== "m1"), false);
mainId = "m2";
set({ threads: [] }); // the main agent was deleted
await sendFromBar("hello again");
check("main agent deleted: a new one", sentTo() === "m2", true);

const t = (state: any, overall = state) => ({ id: "t", title: "", agent: "claude", cwd: "~", createdAt: 0, updatedAt: 0, preview: "", state, overall });
check("needs you beats everything", morePressing("working", "needs-you") === "needs-you", true);
check("failed beats working", morePressing("working", "failed") === "failed", true);
check("working beats done", morePressing("done", "working") === "working", true);
check("a card here before the core says so", shownState(t("working"), true, true) === "needs-you", true);
check("a turn started here before the core says so", shownState(t("idle"), true, false) === "working", true);
check("its bot needs you: the agent shows it", shownState(t("idle", "needs-you"), false, false) === "needs-you", true);
check("its own state only, for a filed row", shownState(t("idle", "needs-you"), false, false, false) === "idle", true);
check("done stays news until looked at", shownState(t("done"), false, false) === "done", true);

// Said while the answer was still coming: asked once it has ended and been read (ui/src/held.ts).
const { hold, afterTurn, cardDone, readWaitOver } = await import("../ui/src/held");
let h = hold(null, "t", "and the size?");
h = hold(h, "t", "in megabytes");
const q = "and the size? in megabytes";
check("said twice mid-answer: one question", h?.text === q, true);
check("another chat's answer ends: still held", afterTurn(h, "other", "done", "t").held === h, true);
let r = afterTurn(h, "t", "done", "t");
check("the answer ends while being read: waits", !r.send && !r.box && !!r.held?.ended, true);
r = cardDone(r.held, "t");
check("then the card is done reading: asked", r.send === q && r.held === null, true);
r = cardDone(h, "t");
check("card done first (nothing to read): waits for the end", !r.send && !!r.held?.read, true);
r = afterTurn(r.held, "t", "done", "t");
check("then the answer ends: asked at once", r.send === q, true);
r = afterTurn(cardDone(h, "t").held, "t", "error", "t");
check("the answer failed: still asked", r.send === q, true);
r = afterTurn(h, "t", "cancelled", "t");
check("the answer was stopped: in the box, not sent", r.box === q && !r.send, true);
r = cardDone(afterTurn(h, "t", "done", "t").held, "new");
check("the bar moved to another chat: in the box, not sent", r.box === q && !r.send, true);
check("the card never says done: asked after the wait", readWaitOver(afterTurn(h, "t", "done", "t").held, "t").send === q, true);
check("the wait ends before the answer: still held", readWaitOver(h, "t").held === h, true);
check("nothing held: nothing to do", JSON.stringify(afterTurn(null, "t", "done", "t")) + JSON.stringify(cardDone(null, "t")) === JSON.stringify({ held: null }).repeat(2), true);
check("said in a new chat after one held: replaces it", hold(h, "u", "hi")?.text === "hi", true);
check("said again after the card was done: still done", !!hold(cardDone(h, "t").held, "t", "too")?.read, true);
console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
