// An agent's mascot, kept: its Look is kept by the core with the agent (looks.keep) the first time a
// window draws it, and drawn from there on, so a later change to the designs (mascot.ts and its
// parts) reaches new agents only, and the face survives anything that happens to a window's own
// storage. The kept looks arrive with the store's start (store.ts loadLooks), before anything draws.
// A missing, broken or outdated one is grown afresh from the agent's id and kept.
//
// Looks from before the core kept them (a window's own storage, `hope.mascot.<id>`) are handed over
// the first time they're drawn, then dropped from there.
import { isLook, lookOf, type Look } from "./mascot";

type Store = Pick<Storage, "getItem" | "removeItem">;
/** Asks the core to keep a look; answers the one it keeps (the first drawn, if there was one). */
export type Keep = (id: string, look: Look) => Promise<unknown>;

const LEGACY = (id: string) => `hope.mascot.${id}`;
const pageStore = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

const kept = new Map<string, Look>();
let keeper: Keep | null = null;

/** At start: the looks the core keeps (by id), and how to keep a new one. */
export function keptLooks(all: Record<string, unknown>, keep: Keep) {
  for (const [id, v] of Object.entries(all)) if (isLook(v, id)) kept.set(id, v);
  keeper = keep;
}

/** The agent's own Look: kept, or (the first time) grown from its id and kept now. */
export function savedLook(id: string, legacy: Store | null = pageStore()): Look {
  const known = kept.get(id);
  if (known) return known;
  let look: Look | null = null;
  try {
    const v: unknown = JSON.parse(legacy?.getItem(LEGACY(id)) ?? "null");
    if (isLook(v, id)) look = v;
  } catch {}
  look ??= lookOf(id);
  kept.set(id, look);
  const keeping = keeper;
  if (keeping) {
    keeping(id, look)
      .then((back) => {
        // Another window kept one first (the same, unless the designs changed in between): its stays.
        if (isLook(back, id)) kept.set(id, back);
        try {
          legacy?.removeItem(LEGACY(id));
        } catch {}
      })
      .catch(() => {}); // not kept (no such chat, bot or engine, or no core): drawn from its id meanwhile
  }
  return look;
}

/** For checks: forget every look this page has, and how to keep one. */
export function forgetKept() {
  kept.clear();
  keeper = null;
}
