// An agent's mascot, kept: its Look is kept by the core with the agent (looks.keep) the first time a
// window draws it, and drawn from there on, so a later change to the designs (mascot.ts and its
// parts) reaches new agents only, and the face survives anything that happens to a window's own
// storage. The kept looks arrive with the store's start (store.ts loadLooks), before anything draws.
// A missing one is grown from the agent's id and kept. Nothing a window draws ever replaces a kept one:
// a kept look this code can't fully draw (a part it doesn't know: taken out of the code, which the
// checks forbid, or added by a newer Hope) is drawn with only that part chosen anew, and one this code
// can't read at all is drawn from the id. The kept one stays as it is, for the Hope that can draw it.
//
// Looks from before the core kept them (a window's own storage, `hope.mascot.<id>`) are handed over
// the first time they're drawn, then dropped from there.
import { isLook, lookOf, repairLook, type Look } from "./mascot";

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

const kept = new Map<string, Look>(); // what this window draws, by id
const inCore = new Set<string>(); // ids the core keeps a look for already: never asked to keep another
let keeper: Keep | null = null;

/** At start: the looks the core keeps (by id), and how to keep a new one. */
export function keptLooks(all: Record<string, unknown>, keep: Keep) {
  keeper = keep;
  for (const [id, v] of Object.entries(all)) {
    inCore.add(id);
    const look = isLook(v, id) ? v : repairLook(v, id);
    if (look) kept.set(id, look);
  }
}

/** The agent's own Look: kept, or (the first time) grown from its id and kept now. */
export function savedLook(id: string, legacy: Store | null = pageStore()): Look {
  const known = kept.get(id);
  if (known) return known;
  let look: Look | null = null;
  try {
    const v: unknown = JSON.parse(legacy?.getItem(LEGACY(id)) ?? "null");
    look = isLook(v, id) ? v : repairLook(v, id);
  } catch {}
  look ??= lookOf(id);
  kept.set(id, look);
  const keeping = inCore.has(id) ? null : keeper; // one it can't read: drawn from the id, not kept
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
  inCore.clear();
  keeper = null;
}
