// An agent's mascot, kept: its Look is saved the first time it's drawn and drawn from then on, so a
// later change to the designs (mascot.ts and its parts) reaches new agents only. Saved in the page's
// own storage, which every Hope window shares; a missing, broken or outdated record is drawn afresh
// from the agent's id and saved again.
import { isLook, lookOf, type Look } from "./mascot";

type Store = Pick<Storage, "getItem" | "setItem">;

const KEY = (id: string) => `hope.mascot.${id}`;
const pageStore = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage refused: drawn from the id every time
  }
};

const kept = new Map<string, Look>();

/** The agent's own Look: saved, or grown from its id and saved now. */
export function savedLook(id: string, store: Store | null = pageStore()): Look {
  const known = kept.get(id);
  if (known) return known;
  let look: Look | null = null;
  try {
    const v: unknown = JSON.parse(store?.getItem(KEY(id)) ?? "null");
    if (isLook(v, id)) look = v;
  } catch {}
  if (!look) {
    look = lookOf(id);
    try {
      store?.setItem(KEY(id), JSON.stringify(look));
    } catch {}
  }
  kept.set(id, look);
  return look;
}

/** For checks: forget what this page has read, so the next call reads the store again. */
export function forgetKept() {
  kept.clear();
}
