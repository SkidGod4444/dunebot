import { isOwnAgent, morePressing, shownState, type AgentState, type Thread } from "./store";

/** A character on the screen's edge: an agent's name and what it's doing, never its answers. */
export type Member = { id: string; title: string; engine: string; state: AgentState; main: boolean };

export const CREW_MAX = 5; // electron/crew-place.mjs MAX

const PRESSING: AgentState[] = ["needs-you", "failed", "working", "done", "idle"];

/**
 * Who's on the screen's edge: the main agent always, and every agent you started that's working,
 * waiting for you, or has news (done or didn't finish, until you look). What it handed to your bots
 * shows in its own state; a bot's chat or a scheduled run never gets a character of its own.
 * The main agent first, then in the order they were made, so nobody jumps about as states change.
 * More than fit: the most pressing stay, and `more` says how many others there are.
 */
export function crewOf(
  threads: Thread[],
  busy: Record<string, boolean>,
  waiting: Record<string, number>,
  max = CREW_MAX,
): { shown: Member[]; more: number } {
  const member = (t: Thread): Member => ({
    id: t.id,
    title: t.title,
    engine: t.agent,
    state: shownState(t, !!busy[t.id], (waiting[t.id] ?? 0) > 0),
    main: !!t.main,
  });
  const all = threads.filter(isOwnAgent).map((t) => ({ t, m: member(t) }));
  const main = all.find((x) => x.m.main);
  const others = all.filter((x) => !x.m.main && x.m.state !== "idle");
  const room = Math.max(0, max - (main ? 1 : 0));
  const kept = [...others]
    .sort((a, b) => PRESSING.indexOf(a.m.state) - PRESSING.indexOf(b.m.state) || a.t.createdAt - b.t.createdAt)
    .slice(0, room);
  kept.sort((a, b) => a.t.createdAt - b.t.createdAt);
  return { shown: [...(main ? [main.m] : []), ...kept.map((x) => x.m)], more: others.length - kept.length };
}

/** The most pressing state on the edge: the window's own name for a screen reader. */
export function crewState(shown: Member[]): AgentState {
  return shown.reduce<AgentState>((a, m) => morePressing(a, m.state), "idle");
}
