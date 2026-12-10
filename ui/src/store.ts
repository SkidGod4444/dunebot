import { useSyncExternalStore } from "react";
import { botOf, loadBots } from "./bots";
import { keptLooks } from "./mascot/saved";

/** "needs-you": waiting for an OK; "done"/"failed": finished and not looked at yet. */
export type AgentState = "working" | "needs-you" | "failed" | "done" | "idle";

/** A chat, shown as an agent: `title` is its name, `agent` its engine (or bot). `parent`/`schedule`:
 * a chat Hope started on its own (a bot's handoff, a scheduled run), filed under that. `overall`:
 * the most pressing state of it and the chats filed under it (core/src/app.rs `views`). */
export type Thread = {
  id: string;
  title: string;
  agent: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  preview: string;
  last?: string;
  finishedAt?: number;
  seenAt?: number;
  parent?: string;
  schedule?: number;
  state?: AgentState;
  overall?: AgentState;
  /** The main agent: the one the bar (⌥⌘) talks to. */
  main?: boolean;
};

/** An agent the user started (not a handoff or a scheduled run). */
export const isOwnAgent = (t: Thread) => !t.parent && t.schedule == null;

const PRESSING: AgentState[] = ["needs-you", "failed", "working", "done", "idle"];
/** The more pressing of two states (the core's order, core/src/app.rs `more_pressing`). */
export function morePressing(a: AgentState, b: AgentState): AgentState {
  return PRESSING.indexOf(a) <= PRESSING.indexOf(b) ? a : b;
}

/** What an agent is doing as shown: the core's word, and this window's own events, which can come a
 * moment before it (a card, a turn starting or ending). `overall`: with the chats filed under it. */
export function shownState(t: Thread, busy: boolean, waiting: boolean, overall = true): AgentState {
  const core = (overall ? t.overall : t.state) ?? "idle";
  const here: AgentState = waiting ? "needs-you" : busy ? "working" : "idle";
  return morePressing(core, here);
}

/** What a state says under an agent's name ("" for idle: its last words show instead). */
export const STATE_TEXT: Record<AgentState, string> = {
  "needs-you": "Needs your OK",
  working: "Working…",
  failed: "Didn't finish",
  done: "Done",
  idle: "",
};

export type Message = {
  id: string;
  threadId: string;
  role: "user" | "assistant" | "tool" | "approval" | "note";
  text: string;
  meta: Record<string, any>;
  createdAt: number;
};

/** `api`: Hope's own agent with the user's key (Settings › AI); `note` says what it needs. */
export type Agent = { id: string; name: string; installed: boolean; version?: string; problem?: string; api?: boolean; note?: string };
/** `mac`: only on macOS (Apple Notes); the Permissions page hides it elsewhere. */
export type ModeRow = { action: string; label: string; mode: "auto" | "always" | "ask" | "never"; choices?: string[]; mac?: boolean; beta?: boolean };
export type LedgerRow = { id: number; threadId?: string; action: string; target: string; decision: string; detail: string; at: number };
export type View = "chat" | "new" | "permissions" | "settings" | "activity" | "fixes" | "schedules";
export type Schedule = {
  id: number; title: string; prompt: string; agent: string; cwd?: string; every: "daily" | "weekdays" | "weekly" | "hourly";
  at: number; weekday: number; enabled: boolean; nextRun: number; lastRun?: number; lastThread?: string; createdAt: number;
};
export type Fix = { id: number; threadId?: string; failure: string; detail?: string; fix: string; createdAt: number; enabled: boolean };
export type Voice = {
  state: "idle" | "listening" | "transcribing" | "downloading" | "ready" | "error";
  level: number;
  progress?: number;
  message?: string;
  source?: string;
};

type State = {
  ready: boolean;
  coreDown: boolean;
  platform: string;
  threads: Thread[];
  messages: Record<string, Message[]>;
  busy: Record<string, boolean>;
  waiting: Record<string, number>;
  activeId: string | null;
  view: View;
  agents: Agent[] | null;
  agentsProblem?: string;
  modes: ModeRow[];
  prefs: Record<string, string | null>;
  material: "glass" | "vibrancy" | "none";
  voice: Voice;
  query: string;
  toast?: string;
  /** What the Hope account allows, as last heard (Hope's server); null: a build without one. */
  hopeKnown?: HopeKnown | null;
  /** A start the account refused (core/src/hope_gate.rs), until dismissed or the account changes. */
  refusal?: { kind: string; message: string; origin: string } | null;
};

let state: State = {
  ready: false,
  coreDown: false,
  platform: window.hope?.platform ?? "darwin",
  threads: [],
  messages: {},
  busy: {},
  waiting: {},
  activeId: null,
  view: "new",
  agents: null,
  modes: [],
  prefs: {},
  material: "none",
  voice: { state: "idle", level: 0 },
  query: "",
};

const subs = new Set<() => void>();
export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  subs.forEach((f) => f());
}
export const get = () => state;
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => pick(state),
  );
}

export const call = <T = any>(method: string, params?: Record<string, unknown>): Promise<T> =>
  window.hope.call(method, params);

import { errorText } from "./errors";
export { errorText };

/** Saves a pref through the core (it checks the value) and takes the prefs it hands back; a refusal
 * shows as a toast and leaves the old value, so a control never shows a choice that wasn't saved. */
export async function savePref(key: string, value: string | null): Promise<boolean> {
  try {
    const r = await call<{ prefs: Record<string, string | null> }>("prefs.set", { key, value });
    set({ prefs: r.prefs });
    return true;
  } catch (e) {
    toast(errorText(e));
    return false;
  }
}

let toastTimer: number | undefined;
export function toast(text: string) {
  set({ toast: text });
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => set({ toast: undefined }), 4000);
}

function upsertThread(list: Thread[], t: Thread) {
  return [t, ...list.filter((x) => x.id !== t.id)].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** While the list of agents is being read: how many of their events came meanwhile. The core answers
 * in a task of its own, so its list can be older than an event that arrived before it: then the list
 * is read again (as Grok Bot's roster does), never left behind its own events. */
let listing: { missed: number } | null = null;

export async function loadThreads(): Promise<Thread[]> {
  let list: Thread[] = [];
  for (let i = 0; i < 3; i++) {
    listing = { missed: 0 };
    try {
      list = await call<Thread[]>("threads.list");
    } finally {
      const missed = listing?.missed ?? 0;
      listing = null;
      if (!missed) return list;
    }
  }
  return list;
}

/** A build with Hope's server (Settings › Account shows plans; voice goes through it). */
export const hopeServerBuild = (s: State) => s.hopeKnown != null;

window.hope?.server
  ?.known()
  .then((k) => set({ hopeKnown: k }))
  .catch(() => set({ hopeKnown: null }));

function onEvent(m: any) {
  if (listing && (m.event === "thread.updated" || m.event === "thread.deleted")) listing.missed++;
  switch (m.event) {
    case "hope.account":
      // News about the account (a plan started, credits in): an old refusal no longer stands.
      set((s) => ({ hopeKnown: { access: m.access, reason: m.reason }, refusal: m.access ? null : s.refusal }));
      break;
    case "hope.refused":
      set({ refusal: { kind: m.kind, message: m.message, origin: m.origin } });
      break;
    case "thread.updated":
      set((s) => ({ threads: upsertThread(s.threads, m.thread) }));
      break;
    case "thread.deleted":
      set((s) => ({
        threads: s.threads.filter((t) => t.id !== m.id),
        activeId: s.activeId === m.id ? null : s.activeId,
        view: s.activeId === m.id ? "new" : s.view,
      }));
      break;
    case "message.created": {
      const msg: Message = m.message;
      set((s) => {
        const list = s.messages[msg.threadId];
        // Already read with the chat (fetched after it was saved): this is it as it began, and the
        // events after it build it up again, so it takes the fetched one's place.
        if (list?.some((x) => x.id === msg.id)) return { messages: { ...s.messages, [msg.threadId]: list.map((x) => (x.id === msg.id ? msg : x)) } };
        if (list) return { messages: { ...s.messages, [msg.threadId]: [...list, msg] } };
        // The caption keeps every turn from its start, and a turn starts with its question, which the
        // core sends just before "turn.started". Without it, a new chat's first answer has no question
        // above it on the card and isn't read aloud.
        if (trackTurns && msg.role === "user") return { messages: { ...s.messages, [msg.threadId]: [msg] } };
        return {};
      });
      break;
    }
    case "message.updated": {
      const msg: Message = m.message;
      set((s) => {
        const patch: Partial<State> = {};
        const list = s.messages[msg.threadId];
        if (list) patch.messages = { ...s.messages, [msg.threadId]: list.map((x) => (x.id === msg.id ? msg : x)) };
        if (msg.role === "approval" && msg.meta.status !== "pending")
          patch.waiting = { ...s.waiting, [msg.threadId]: Math.max(0, (s.waiting[msg.threadId] ?? 1) - 1) };
        return patch;
      });
      break;
    }
    case "message.delta":
      set((s) => {
        const list = s.messages[m.threadId];
        if (!list) return {};
        return { messages: { ...s.messages, [m.threadId]: list.map((x) => (x.id === m.messageId ? { ...x, text: x.text + m.delta } : x)) } };
      });
      break;
    case "approval.request":
      set((s) => ({ waiting: { ...s.waiting, [m.threadId]: (s.waiting[m.threadId] ?? 0) + 1 } }));
      break;
    case "turn.started":
      // The caption keeps every turn from its start (so a fast reply can't arrive before it looks), if
      // its question didn't already start the list.
      set((s) => ({ busy: { ...s.busy, [m.threadId]: true }, ...(trackTurns && !s.messages[m.threadId] ? { messages: { ...s.messages, [m.threadId]: [] } } : {}) }));
      break;
    case "turn.ended":
      set((s) => ({ busy: { ...s.busy, [m.threadId]: false } }));
      break;
    case "voice.state":
      set((s) => ({ voice: { ...s.voice, ...m, level: m.state === "listening" ? s.voice.level : 0 } }));
      break;
    case "voice.level":
      set((s) => (s.voice.state === "listening" ? { voice: { ...s.voice, level: m.level } } : {}));
      break;
    case "prefs.updated":
      set({ prefs: m.prefs });
      break;
    case "bots.changed": {
      // The picked bot was deleted (the core moved the pick to its engine): show what the core says.
      const picked = get().prefs.agent;
      if (picked?.startsWith("bot-") && !(m.bots ?? []).some((b: { id: string }) => b.id === picked))
        call<Settings>("settings.get").then((s) => set({ prefs: s.prefs })).catch(() => {});
      break;
    }
    case "chord.keys": // other keys picked in Settings
      set((s) => ({ prefs: { ...s.prefs, "keys.chord": m.name } }));
      break;
    case "core.exit":
      set({ coreDown: true });
      break;
  }
}

type Settings = { modes: ModeRow[]; prefs: Record<string, string | null> };

/** The mascots the core keeps (ui/src/mascot/saved.ts), before anything draws one. A core that
 * doesn't keep them yet: each is drawn from its id. */
async function loadLooks() {
  const all = await call<Record<string, unknown>>("looks.list").catch(() => ({}));
  keptLooks(all, (id, look) => call("looks.keep", { id, look }));
}

export async function boot() {
  window.hope.onEvent(onEvent);
  window.hope.onNav((view) => {
    if (view.startsWith("thread:")) openThread(view.slice(7));
    else set({ view: view as View });
  });
  const [threads, settings] = await Promise.all([loadThreads(), call<Settings>("settings.get"), loadBots(), loadLooks()]);
  set({ ready: true, threads, modes: settings.modes, prefs: settings.prefs });
  const asked = location.hash.match(/^#main:(.+)$/)?.[1];
  if (asked?.startsWith("thread:")) await openThread(asked.slice(7));
  else if (asked && asked !== "chat") set({ view: asked as View });
  else if (threads.find(isOwnAgent)) await openThread(threads.find(isOwnAgent)!.id);
  loadAgents();
}

/** The bar: no engine scan (that starts codemax); it talks to the main agent (Bar.tsx). */
export async function bootBar() {
  window.hope.onEvent(onEvent);
  const [threads, settings] = await Promise.all([loadThreads(), call<Settings>("settings.get"), loadBots()]);
  set({ ready: true, threads, modes: settings.modes, prefs: settings.prefs, view: "chat", activeId: null });
  await openMain();
}

/** The main agent (the core makes one if there's none, or it was deleted), open in the bar. */
export async function openMain(): Promise<string> {
  const t = await call<Thread>("threads.main");
  set((s) => ({ threads: upsertThread(s.threads, t) }));
  // The answer card knows the bar's agent by this (Caption.tsx).
  if (get().prefs["bar.thread"] !== t.id) await savePref("bar.thread", t.id);
  if (get().activeId !== t.id) await openThread(t.id, false);
  return t.id;
}

/** Your agents on the screen's edge: the list and its events, nothing else (no engine scan). */
export async function bootCrew() {
  window.hope.onEvent(onEvent);
  const [threads] = await Promise.all([loadThreads(), loadLooks()]);
  set({ ready: true, threads, view: "chat", activeId: null });
}

/** The answer beside the pointer: the chats it's asked to show, and your settings (to speak or not). */
let trackTurns = false;
export async function bootCaption() {
  trackTurns = true;
  window.hope.onEvent(onEvent);
  const [threads, settings] = await Promise.all([loadThreads(), call<Settings>("settings.get"), loadBots()]);
  set({ ready: true, threads, modes: settings.modes, prefs: settings.prefs, view: "chat", activeId: null });
}

/** The keys that tap (open the bar) and hold (talk) on macOS: pref `keys.chord` (⌥⌘ by default). */
export const KEYS = [
  ["opt-cmd", "⌥⌘"],
  ["ctrl-opt", "⌃⌥"],
  ["ctrl-cmd", "⌃⌘"],
  ["right-cmd", "Right ⌘"],
] as const;
export function keysLabel(prefs: Record<string, string | null>) {
  return (KEYS.find(([k]) => k === prefs["keys.chord"]) ?? KEYS[0])[1];
}

/** A bar chat with no question or answer for this long is left; the next question starts a new one. */
/** What the bar asks goes to the main agent, whatever the bar last showed (another agent's card);
 * its conversation goes on until "Start fresh". */
export async function sendFromBar(text: string) {
  const s = get();
  const open = s.activeId && s.threads.some((t) => t.id === s.activeId && t.main) ? s.activeId : null;
  const id = open ?? (await openMain());
  // Its answer is read aloud and shown beside the pointer: the agent is asked to keep it short.
  return (await send(id, text, true)) ? id : null;
}

/** The bar's engine picker: the main agent's engine (fresh on it if it said anything: an engine can't
 * take over another's conversation), whatever agent's card the bar shows, and new agents' too. False
 * when the core refused (the toast says why: still working, say). */
export async function pickMainEngine(engine: string) {
  try {
    const main = get().threads.find((t) => t.main);
    if (main) await call("threads.engine", { id: main.id, engine });
    await savePref("agent", engine);
    return true;
  } catch (e) {
    toast(errorText(e));
    return false;
  }
}

/** "Start fresh" (`engine`: and on that engine from now on). False when the core refused (the toast
 * says why). */
export async function startFresh(id: string, engine?: string) {
  try {
    await call("threads.fresh", { id, ...(engine ? { engine } : {}) });
    return true;
  } catch (e) {
    toast(errorText(e));
    return false;
  }
}

/** Finds the agents on this computer. A failure is said where the agents are listed (agentsProblem),
 * never "looking" forever. */
export async function loadAgents() {
  try {
    const r = await call<{ agents: Agent[]; problem?: string }>("agents.list");
    set({ agents: r.agents, agentsProblem: r.problem });
  } catch (e) {
    set({ agents: get().agents ?? [], agentsProblem: `Couldn't look for agents: ${errorText(e)}` });
  }
}

/** Opens an agent. `seen`: the user is looking at it now (not the bar opening in the background). */
export async function openThread(id: string, seen = true) {
  set({ activeId: id, view: "chat" });
  if (seen) markSeen(id);
  const had = new Set((get().messages[id] ?? []).map((m) => m.id));
  const r = await call<{ thread: Thread; messages: Message[] }>("threads.get", { id });
  set((s) => {
    // The core answers this in its own task: it may have read the chat before a message that came
    // here meanwhile (a question just asked, its answer so far). Those stay as their events made
    // them, and their events go on from there; the rest is as read.
    const came = new Map((s.messages[id] ?? []).filter((m) => !had.has(m.id)).map((m) => [m.id, m]));
    const list = r.messages.map((m) => came.get(m.id) ?? m);
    const read = new Set(list.map((m) => m.id));
    for (const m of came.values()) if (!read.has(m.id)) list.push(m);
    const waiting = list.filter((x) => x.role === "approval" && x.meta.status === "pending").length;
    return { messages: { ...s.messages, [id]: list }, waiting: { ...s.waiting, [id]: waiting } };
  });
}

/** A finished or failed turn is news until the user looks at its agent. */
export function markSeen(id: string) {
  const t = get().threads.find((x) => x.id === id);
  if (t && (t.state === "done" || t.state === "failed" || t.overall === "done" || t.overall === "failed")) call("threads.seen", { id }).catch(() => {});
}

export async function startChat(agent: string, cwd: string | null, firstMessage: string) {
  const t = await call<Thread>("threads.create", { agent, title: "New agent", ...(cwd ? { cwd } : {}) });
  set((s) => ({ threads: upsertThread(s.threads, t), messages: { ...s.messages, [t.id]: [] }, activeId: t.id, view: "chat" }));
  if (firstMessage.trim()) await send(t.id, firstMessage);
}

/** False when the core refused it (the toast says why). */
export async function send(threadId: string, text: string, spoken = false) {
  try {
    await call("threads.send", { id: threadId, text, ...(spoken ? { spoken } : {}) });
    return true;
  } catch (e) {
    // Refused by the Hope account: its card says so, with the way to the account page.
    if (get().refusal?.message !== errorText(e)) toast(errorText(e));
    return false;
  }
}

/** Returns why the answer was refused, or null. */
export async function answer(approvalId: string, decision: "once" | "chat" | "deny"): Promise<string | null> {
  try {
    await call("approvals.respond", { id: approvalId, decision });
    return null;
  } catch (e) {
    const why = errorText(e);
    const text = why.startsWith("too soon") ? "Take a second to read the card first." : "That card was already answered or has expired.";
    toast(text);
    return text;
  }
}

export async function setMode(action: string, mode: string) {
  try {
    const r = await call<{ modes: ModeRow[] }>("settings.set", { action, mode });
    set({ modes: r.modes });
  } catch (e) {
    toast(errorText(e));
  }
}

/** Each agent's two letters on its badge (badges are grey: the app is black and white only). */
export const AGENT_LOOK: Record<string, { short: string }> = {
  claude: { short: "Cl" },
  codex: { short: "Cx" },
  cursor: { short: "Cu" },
  opencode: { short: "Oc" },
  grok: { short: "Gk" },
  antigravity: { short: "Ag" },
  copilot: { short: "Co" },
  echo: { short: "Ec" },
};

export function agentName(id: string) {
  const bot = botOf(id);
  if (bot) return bot.name;
  const a = get().agents?.find((x) => x.id === id);
  if (a) return a.name.replace(/\s*\(test, no AI\)/, "");
  return { claude: "Claude Code", codex: "Codex", echo: "Echo" }[id] ?? id;
}
