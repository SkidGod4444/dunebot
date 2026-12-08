// Where the crew (your agents as little characters on the screen's edge) sits. Pure (no Electron),
// so it can be checked on its own: scripts/check_crew.mjs.
//
// A column against one side of the main screen's work area, its middle a little below the screen's
// (where the eye rests less than at the top). The window is only as big as the characters: what it
// covers is never in the way of another app for more than their width. Hovering one widens it inward
// for the name beside it; the characters stay where they are (the page keeps them on the edge).

export const SIZE = 48; // one character
export const REST = 28; // the main agent while idle: small (and faded, Crew.tsx), till pointed at
export const GAP = 8; // between characters
export const PAD = 8; // room around them (a character bounces)
export const MORE = 28; // the "+3" under them when there are more than fit
export const MAX = 5; // characters shown at most
export const WIDE = 260; // with a name beside one
const EDGE = 4; // from the screen's edge
const LOW = 0.58; // the column's middle, down the screen

/**
 * @param {{x:number,y:number,width:number,height:number}} wa the main screen's work area
 * @param {number} n characters shown (1..MAX)
 * @param {boolean} more a "+N" under them
 * @param {"right"|"left"} edge
 * @param {boolean} wide a name shown beside one
 * @returns {{x:number,y:number,width:number,height:number}} the window's bounds
 */
export function placeCrew(wa, n, more, edge = "right", wide = false) {
  const count = Math.max(1, Math.min(MAX, n));
  const height = 2 * PAD + count * SIZE + (count - 1) * GAP + (more ? GAP + MORE : 0);
  const width = wide ? WIDE : SIZE + 2 * PAD;
  const x = edge === "left" ? wa.x + EDGE : wa.x + wa.width - EDGE - width;
  const mid = wa.y + Math.round(wa.height * LOW);
  const y = Math.max(wa.y + EDGE, Math.min(mid - Math.round(height / 2), wa.y + wa.height - EDGE - height));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

/**
 * Which character (0, 1…), the "+N" ("more") or nothing (null) is under the pointer, from the
 * window's bounds: for Linux on X11, where a click-through window hears no pointer (Electron's
 * `forward` is macOS and Windows only), so main asks the pointer where it is instead.
 * @param {{x:number,y:number,width:number,height:number}} b the window's bounds
 * @param {{x:number,y:number}} p the pointer
 */
export function slotAt(b, p, n, more, edge = "right", rest = false) {
  const count = Math.max(0, Math.min(MAX, n));
  const near = edge === "left" ? p.x - (b.x + PAD) : b.x + b.width - PAD - p.x; // from the characters' outer side
  const y = p.y - (b.y + PAD);
  if (y < 0) return null;
  const i = Math.floor(y / (SIZE + GAP));
  const within = y - i * (SIZE + GAP);
  // The first one resting (the main agent, idle): drawn REST big in its slot's outer bottom corner.
  if (i === 0 && rest && count > 0) return within >= SIZE - REST && within < SIZE && near >= 0 && near < REST ? 0 : null;
  if (i < count && within < SIZE && near >= 0 && near < SIZE) return i;
  const below = y - (count * SIZE + (count - 1) * GAP + GAP);
  if (more && below >= 0 && below < MORE && near >= 0 && near < SIZE) return "more";
  return null;
}
