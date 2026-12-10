// Faces: eyes and mouths in a 1930s rubber-hose manner, drawn here from scratch. Black ink, white eye
// whites. Eight eye families, each drawn for all five agent states; seventeen mouths grouped by
// feeling, mostly small and quiet. The `small` variant (24 px and below) drops teeth lines and pie
// cuts and thickens strokes.
//
// Coordinates are the face's own: (0, 0) is its middle, eyes above, mouth below. Everything stays
// inside FACE_BOX, which is what the body leaves room for.

export type AgentState = "idle" | "working" | "needs-you" | "done" | "failed";
export const STATES: readonly AgentState[] = ["idle", "working", "needs-you", "done", "failed"];

export type Box = [number, number, number, number];
export type Part = { svg: string; box: Box };

/** Every eye and mouth stays inside this box (scaled with the face). */
export const FACE_BOX = { x0: -10, y0: -10.7, x1: 10, y1: 9.8 };

const INK = "#1B1A1F";
const WHITE = "#FFFFFF";
const TONGUE = "#F2788B";
const DEG = Math.PI / 180;

export const r2 = (v: number) => {
  const x = Math.round(v * 100) / 100;
  return Object.is(x, -0) ? "0" : String(x);
};

class Ext {
  x0 = Infinity;
  y0 = Infinity;
  x1 = -Infinity;
  y1 = -Infinity;
  pt(x: number, y: number, pad = 0) {
    this.x0 = Math.min(this.x0, x - pad);
    this.y0 = Math.min(this.y0, y - pad);
    this.x1 = Math.max(this.x1, x + pad);
    this.y1 = Math.max(this.y1, y + pad);
  }
  ell(cx: number, cy: number, rx: number, ry: number, pad = 0) {
    this.pt(cx - rx, cy - ry, pad);
    this.pt(cx + rx, cy + ry, pad);
  }
  box(): Box {
    return [this.x0, this.y0, this.x1, this.y1].map((v) => Math.round(v * 100) / 100) as Box;
  }
}

// ---- drawing helpers ---------------------------------------------------------------------------
const ellipse = (cx: number, cy: number, rx: number, ry: number, attrs: string) =>
  `<ellipse cx="${r2(cx)}" cy="${r2(cy)}" rx="${r2(rx)}" ry="${r2(ry)}" ${attrs}/>`;
const path = (d: string, attrs: string) => `<path d="${d}" ${attrs}/>`;
const P = (x: number, y: number) => `${r2(x)} ${r2(y)}`;
const ink = (w: number) => `fill="none" stroke="${INK}" stroke-width="${r2(w)}" stroke-linecap="round" stroke-linejoin="round"`;

/** A solid pupil with a pie-cut wedge opening toward `angle` (degrees; 0 is right, -90 up). */
function pupil(cx: number, cy: number, rx: number, ry: number, angle: number, small: boolean) {
  if (small) {
    // no pie cut when tiny: a solid pupil and one round glint
    const g = Math.min(rx, ry) * 0.38;
    return ellipse(cx, cy, rx, ry, `fill="${INK}"`) + ellipse(cx + rx * 0.38, cy - ry * 0.38, g, g, `fill="${WHITE}"`);
  }
  const a = angle * DEG, half = 27 * DEG;
  const ax = cx + rx * 0.22 * Math.cos(a), ay = cy + ry * 0.22 * Math.sin(a);
  const p1 = P(cx + rx * Math.cos(a + half), cy + ry * Math.sin(a + half));
  const p2 = P(cx + rx * Math.cos(a - half), cy + ry * Math.sin(a - half));
  return path(`M${P(ax, ay)}L${p1}A${r2(rx)} ${r2(ry)} 0 1 1 ${p2}Z`, `fill="${INK}"`);
}

/**
 * Part of an ellipse cut by a line: the line runs from height `yl` at the ellipse's left edge to `yr`
 * at its right (in radii: -1 is the top, 1 the bottom), bowed by `bulge` (down is positive).
 */
function chord(cx: number, cy: number, rx: number, ry: number, yl: number, yr: number, keep: "above" | "below", bulge = 0) {
  const m = (yr - yl) / 2, c = (yl + yr) / 2;
  const A = 1 + m * m, B = 2 * m * c, C = c * c - 1;
  const disc = B * B - 4 * A * C;
  if (disc <= 0) return null;
  const u1 = (-B - Math.sqrt(disc)) / (2 * A), u2 = (-B + Math.sqrt(disc)) / (2 * A);
  const L = { x: cx + rx * u1, y: cy + ry * (m * u1 + c) }, R = { x: cx + rx * u2, y: cy + ry * (m * u2 + c) };
  const ctrl = { x: (L.x + R.x) / 2, y: (L.y + R.y) / 2 + bulge * 2 };
  const line = `M${P(L.x, L.y)}Q${P(ctrl.x, ctrl.y)} ${P(R.x, R.y)}`;
  const large = keep === "above" ? (c > 0 ? 1 : 0) : c < 0 ? 1 : 0;
  const sweep = keep === "above" ? 0 : 1;
  return { line, region: `${line}A${r2(rx)} ${r2(ry)} 0 ${large} ${sweep} ${P(L.x, L.y)}Z` };
}

/** A closed happy eye: an arch. */
function arch(cx: number, cy: number, w: number, h: number, sw: number, ext: Ext) {
  ext.pt(cx - w, cy + h * 0.4, sw / 2);
  ext.pt(cx + w, cy - h, sw / 2);
  return path(`M${P(cx - w, cy + h * 0.4)}Q${P(cx, cy - h * 1.35)} ${P(cx + w, cy + h * 0.4)}`, ink(sw));
}

/** A short brow over an eye; `tilt` > 0 raises its inner end (worried), < 0 lowers it (determined). */
function brow(cx: number, top: number, side: -1 | 1, len: number, tilt: number, sw: number, ext: Ext, arc = 0.7) {
  const inner = cx - side * len * 0.5, outer = cx + side * len * 0.5;
  const yi = top - tilt, yo = top + tilt * 0.4;
  ext.pt(inner, yi, sw / 2), ext.pt(outer, yo, sw / 2), ext.pt(cx, Math.min(yi, yo) - arc, sw / 2);
  return path(`M${P(outer, yo)}Q${P(cx, (yi + yo) / 2 - arc * 2)} ${P(inner, yi)}`, ink(sw));
}

// ---- eyes --------------------------------------------------------------------------------------
export type EyeFamily = "lidded" | "pie" | "googly" | "bean" | "brow" | "cheeky" | "spark";
/** What a new mascot picks from, and how often each turns up (the heavy-lidded retro eye most of
 * all). To retire a family, take it out of here only: it stays in EYES_DRAWN. */
export const EYE_FAMILIES: readonly [EyeFamily, number][] = [
  ["lidded", 5],
  ["googly", 2],
  ["bean", 2],
  ["brow", 2],
  ["cheeky", 2],
  ["pie", 2],
  ["spark", 1],
];
/** Every family a mascot may wear, a kept one included (mascot.ts isLook). Agents keep their faces
 * for good, so a family that ever shipped stays here and drawn (scripts/check_mascot.ts pins them). */
export const EYES_DRAWN: readonly EyeFamily[] = ["lidded", "pie", "googly", "bean", "brow", "cheeky", "spark"];

export type EyeCtx = {
  small: boolean;
  /** The heavy upper lid's colour: a darker body tone. */
  lid: string;
  /** The body's colour (a lower lid pushing up is the body). */
  body: string;
  /** Where this agent's eyes rest when idle (-1…1 each way). */
  look: { x: number; y: number };
};
/** What the eyes are doing, for checks: how far the upper lid is down (0 open … 1 shut) and the gaze. */
export type EyeMeta = { lid: number; gazeX: number };

const EY = -3; // eye height
const W = (small: boolean) => (small ? 1.55 : 1); // outline width

export function drawEyes(family: EyeFamily, state: AgentState, ctx: EyeCtx): Part & { meta: EyeMeta } {
  const ext = new Ext();
  const { small } = ctx;
  const sw = W(small);
  let svg = "";
  let meta: EyeMeta = { lid: 0, gazeX: 0 };
  const each = (fn: (side: -1 | 1) => string) => fn(-1) + fn(1);

  // A white with an outline, a pupil that can look about, an optional heavy lid.
  const outlined = (o: {
    ex: number; rx: number; ry: number; prx: number; pry: number; gx: number; gy: number; cut: number;
    lid?: [number, number] | null; lidFill?: string; lower?: number | null; round?: boolean;
  }) =>
    each((side) => {
      const cx = side * o.ex, cy = EY;
      ext.ell(cx, cy, o.rx, o.ry, sw / 2);
      const mx = o.rx - o.prx - 0.45, my = o.ry - o.pry - 0.4;
      const px = cx + o.gx * mx, py = cy + o.gy * my;
      let s = ellipse(cx, cy, o.rx, o.ry, `fill="${WHITE}"`);
      // The pupil sits in a gaze group a live face moves (ui/src/mascot/live.ts), clipped to its white.
      // __ID__ is the mascot's own id (mascot.ts), so two mascots on a page never share a clip.
      const clip = `__ID__-w${side < 0 ? "l" : "r"}`;
      s += `<clipPath id="${clip}">${ellipse(cx, cy, o.rx, o.ry, "")}</clipPath>`;
      s += `<g clip-path="url(#${clip})"><g class="hm-gaze" data-tx="${r2(mx * 0.85)}" data-ty="${r2(my * 0.75)}">`;
      s += o.round ? pupilRound(px, py, o.prx, small) : pupil(px, py, o.prx, o.pry, o.cut, small);
      s += `</g></g>`;
      if (o.lower != null) {
        const ch = chord(cx, cy, o.rx, o.ry, o.lower, o.lower, "below", -0.35);
        if (ch) s += path(ch.region, `fill="${ctx.body}"`) + path(ch.line, ink(sw));
      }
      if (o.lid) {
        // o.lid: [inner, outer] heights; the inner edge is the one toward the nose
        const [inner, outer] = o.lid;
        const ch = chord(cx, cy, o.rx, o.ry, side < 0 ? outer : inner, side < 0 ? inner : outer, "above", 0.3);
        if (ch) s += path(ch.region, `fill="${o.lidFill ?? ctx.lid}"`) + path(ch.line, ink(sw));
      }
      return s + ellipse(cx, cy, o.rx, o.ry, ink(sw));
    });

  // A solid eye (no white), optionally with its top cut away by a lid line.
  const solid = (o: {
    ex: number; rx: number; ry: number; cut?: number; lid?: [number, number] | null; glint?: number; spark?: boolean; flick?: boolean;
  }) =>
    each((side) => {
      const cx = side * o.ex, cy = EY + 0.6;
      ext.ell(cx, cy, o.rx, o.ry, 0);
      let s: string;
      if (o.lid) {
        const [inner, outer] = o.lid;
        const ch = chord(cx, cy, o.rx, o.ry, side < 0 ? outer : inner, side < 0 ? inner : outer, "below", 0);
        s = ch ? path(ch.region, `fill="${INK}"`) : ellipse(cx, cy, o.rx, o.ry, `fill="${INK}"`);
      } else if (o.cut != null && !small) s = pupil(cx, cy, o.rx, o.ry, o.cut, false);
      else s = ellipse(cx, cy, o.rx, o.ry, `fill="${INK}"`);
      if (o.glint) {
        const gy = o.lid ? cy + o.ry * 0.05 : cy - o.ry * 0.42;
        const g = small ? o.glint * 1.25 : o.glint;
        s += ellipse(cx + o.rx * 0.34, gy, g, g, `fill="${WHITE}"`);
        if (o.spark && !small) s += ellipse(cx - o.rx * 0.3, cy + o.ry * 0.42, g * 0.45, g * 0.45, `fill="${WHITE}"`);
      }
      if (o.flick) {
        // a single lash flicked up at the outer top corner
        const x0 = cx + side * o.rx * 0.62, y0 = cy - o.ry * 0.78;
        const x1 = cx + side * (o.rx + 1.5), y1 = cy - o.ry - 1;
        ext.pt(x1, y1, sw / 2);
        s += path(`M${P(x0, y0)}Q${P(x0 + side * 1.1, y0 - 0.1)} ${P(x1, y1)}`, ink(sw * 1.05));
      }
      // No white to look about in: the whole eye glances, a little.
      return `<g class="hm-gaze" data-tx="0.55" data-ty="0.4">${s}</g>`;
    });

  const arches = (ex: number, w: number, h: number) => each((side) => arch(side * ex, EY + 0.6, w, h, small ? 2 : 1.5, ext));
  const brows = (ex: number, top: number, len: number, tilt: number, arc = 0.7) =>
    each((side) => brow(side * ex, top, side, len, tilt, small ? 1.7 : 1.25, ext, arc));

  const look = ctx.look;
  switch (family) {
    // The retro default: outlined whites, a heavy lid in a darker body tone, pie-cut pupils.
    case "lidded": {
      const base = { ex: 4.6, rx: 3.9, ry: 4.5, prx: 2.05, pry: 2.5, cut: -50 };
      if (state === "idle") {
        // a heavy lid looks almost straight ahead: never the half-lidded sideways glance
        meta = { lid: 0.24, gazeX: look.x * 0.5 };
        svg = outlined({ ...base, gx: look.x * 0.5, gy: 0.2 + look.y * 0.3, lid: [-0.52, -0.52] });
      } else if (state === "working") {
        meta = { lid: 0.42, gazeX: 0 };
        svg = outlined({ ...base, gx: 0, gy: 0.75, cut: -30, lid: [-0.3, -0.44] });
      } else if (state === "needs-you") {
        meta = { lid: 0.05, gazeX: 0 };
        svg = outlined({ ...base, rx: 4.15, ry: 4.85, prx: 2.2, pry: 2.7, gx: 0, gy: -0.1, lid: [-0.9, -0.9] });
      } else if (state === "done") svg = arches(4.6, 3.1, 2.4);
      else {
        meta = { lid: 0.3, gazeX: 0.15 };
        svg = outlined({ ...base, gx: 0.15, gy: 0.7, cut: -60, lid: [-0.8, -0.15] });
      }
      break;
    }
    // 1930s pie eyes: tall solid ovals with a wedge cut out; the wedge shows where they look.
    case "pie": {
      const base = { ex: 3.55, rx: 2, ry: 3.5 };
      if (state === "idle") svg = solid({ ...base, cut: -42 });
      else if (state === "working") svg = solid({ ...base, lid: [-0.3, -0.38], glint: 0.42 });
      else if (state === "needs-you") svg = solid({ ...base, ry: 3.8, rx: 2.15, cut: -50 });
      else if (state === "done") svg = arches(3.6, 2.1, 1.9);
      else svg = solid({ ...base, lid: [-0.8, -0.1], glint: 0.42 }) + brows(3.8, EY - 4.6, 3, 0.9, 0.2);
      break;
    }
    // Round whites, round pupils that roll about.
    case "googly": {
      const base = { ex: 4.5, rx: 3.75, ry: 3.75, prx: 1.75, pry: 1.75, cut: 0, round: true };
      if (state === "idle") svg = outlined({ ...base, gx: look.x * 1.4, gy: 0.15 + look.y * 0.4 });
      else if (state === "working") svg = outlined({ ...base, gx: 0.55, gy: 0.75, lid: [-0.35, -0.55] });
      else if (state === "needs-you") svg = outlined({ ...base, rx: 4.15, ry: 4.15, prx: 2.05, pry: 2.05, gx: 0, gy: -0.15 });
      else if (state === "done") svg = arches(4.5, 2.9, 2.3);
      else svg = outlined({ ...base, prx: 1.35, pry: 1.35, gx: -0.2, gy: 0.85 }) + brows(4.5, EY - 4.9, 3.4, 1, 0.3);
      if (state === "working") meta = { lid: 0.24, gazeX: 0.55 };
      break;
    }
    // Tall narrow whites with tall pupils sitting low.
    case "bean": {
      const base = { ex: 3.35, rx: 2.85, ry: 4.7, prx: 1.6, pry: 2.45, cut: -55 };
      if (state === "idle") svg = outlined({ ...base, gx: look.x * 0.8, gy: 0.55 });
      else if (state === "working") {
        meta = { lid: 0.4, gazeX: 0 };
        svg = outlined({ ...base, gx: 0, gy: 0.95, lid: [-0.32, -0.5] });
      } else if (state === "needs-you") svg = outlined({ ...base, ry: 5.05, rx: 3, gx: 0, gy: -0.45 });
      else if (state === "done") svg = arches(3.4, 2.3, 2.6);
      else {
        meta = { lid: 0.32, gazeX: 0 };
        svg = outlined({ ...base, gx: 0, gy: 0.95, lid: [-0.85, -0.2] });
      }
      break;
    }
    // Ovals with round pupils, and thick brows that carry the feeling.
    case "brow": {
      const base = { ex: 4.4, rx: 3.35, ry: 3.95, prx: 1.55, pry: 1.55, cut: 0, round: true };
      const top = EY - 3.95 - 1.5;
      if (state === "idle") svg = outlined({ ...base, gx: look.x, gy: 0.2 }) + brows(4.5, top + 0.7, 3.8, 0, 0.45);
      else if (state === "working") svg = outlined({ ...base, gx: 0, gy: 0.7 }) + brows(4.3, top + 0.9, 4, -0.3, 0.35); // focused, not cross
      else if (state === "needs-you") svg = outlined({ ...base, rx: 3.6, ry: 4.2, prx: 1.75, pry: 1.75, gx: 0, gy: -0.1 }) + brows(4.5, top + 0.15, 4, 0.2, 0.75);
      else if (state === "done") svg = arches(4.4, 2.8, 2.2) + brows(4.5, top + 0.2, 3.8, 0, 1);
      else svg = outlined({ ...base, gx: 0, gy: 0.8 }) + brows(4.3, top + 0.3, 4, 1.3, 0.3);
      break;
    }
    // Wide whites with the cheeks pushing up from below: a smile in the eyes.
    case "cheeky": {
      const base = { ex: 4.6, rx: 4, ry: 3.7, prx: 1.9, pry: 2.2, cut: -45 };
      if (state === "idle") svg = outlined({ ...base, gx: look.x * 0.5, gy: -0.1, lower: 0.45 });
      else if (state === "working") {
        svg = outlined({ ...base, gx: 0, gy: -0.15, lower: 0.12 });
      } else if (state === "needs-you") svg = outlined({ ...base, ry: 4.2, rx: 4.15, gx: 0, gy: -0.1 });
      else if (state === "done") svg = arches(4.6, 3, 2.1);
      else {
        meta = { lid: 0.3, gazeX: 0 };
        svg = outlined({ ...base, gx: 0, gy: 0.8, lid: [-0.85, -0.25] });
      }
      break;
    }
    // Round shiny eyes, two glints each.
    case "spark": {
      const base = { ex: 4.3, rx: 2.4, ry: 2.6, glint: 0.82, spark: true, flick: false };
      if (state === "idle") svg = solid(base);
      else if (state === "working") svg = solid({ ...base, lid: [-0.3, -0.38], glint: 0.55 });
      else if (state === "needs-you") svg = solid({ ...base, rx: 2.65, ry: 2.85, glint: 0.92 });
      else if (state === "done") svg = arches(4.2, 2.4, 2);
      else svg = solid({ ...base, lid: [-0.75, -0.1], glint: 0.55 }) + brows(4.3, EY - 4.1, 3.2, 1, 0.2);
      break;
    }
  }
  return { svg, box: ext.box(), meta };
}

function pupilRound(cx: number, cy: number, r: number, small: boolean) {
  const g = r * (small ? 0.42 : 0.34);
  return ellipse(cx, cy, r, r, `fill="${INK}"`) + ellipse(cx + r * 0.4, cy - r * 0.4, g, g, `fill="${WHITE}"`);
}

// ---- mouths ------------------------------------------------------------------------------------
export const MY = 5.4; // mouth height

export type Mouth = {
  id: string;
  /** A big cartoon mouth (teeth, tongue): only for strong moments. */
  strong: boolean;
  /** One-sided (a tongue at a corner). */
  asymmetric: boolean;
  draw(small: boolean): Part;
};

const line = (d: string, small: boolean, w = 1.15) => path(d, ink(small ? 1.6 : w));

/** A drawing's extent, read from what it draws: every point of its paths (curves stay inside their
 * control points) and every ellipse, padded by half the widest stroke. */
function measure(svg: string): Box {
  const ext = new Ext();
  const pad = Math.max(0, ...[...svg.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => +m[1])) / 2;
  for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) {
    const n = d.match(/-?\d*\.?\d+/g)!.map(Number);
    for (let i = 0; i + 1 < n.length; i += 2) ext.pt(n[i], n[i + 1], pad);
  }
  for (const [, cx, cy, rx, ry] of svg.matchAll(/<ellipse cx="([-\d.]+)" cy="([-\d.]+)" rx="([-\d.]+)" ry="([-\d.]+)"/g)) ext.ell(+cx, +cy, +rx, +ry, pad);
  return ext.box();
}

function mouth(id: string, strong: boolean, asymmetric: boolean, fn: (small: boolean, y: number) => string): Mouth {
  return {
    id, strong, asymmetric,
    draw(small) {
      const svg = fn(small, MY);
      return { svg, box: measure(svg) };
    },
  };
}

// Dimples: short ticks at a smile's ends, the rubber-hose way (left out when small).
const ticks = (x: number, y: number, small: boolean) =>
  small ? "" : path(`M${P(-x - 0.5, y - 0.75)}L${P(-x + 0.15, y + 0.45)}M${P(x + 0.5, y - 0.75)}L${P(x - 0.15, y + 0.45)}`, ink(0.85));

export const MOUTHS: Record<string, Mouth> = Object.fromEntries(
  [
    // idle: calm
    mouth("smile", false, false, (s, y) => line(`M${P(-2.4, y - 0.35)}Q${P(0, y + 2)} ${P(2.4, y - 0.35)}`, s)),
    mouth("soft", false, false, (s, y) => line(`M${P(-3.3, y - 0.2)}Q${P(0, y + 1.9)} ${P(3.3, y - 0.2)}`, s) + ticks(3.3, y - 0.2, s)),
    mouth("cat", false, false, (s, y) => line(`M${P(-2.7, y - 0.3)}Q${P(-1.35, y + 1.9)} ${P(0, y + 0.1)}Q${P(1.35, y + 1.9)} ${P(2.7, y - 0.3)}`, s)),
    mouth("content", false, false, (s, y) => line(`M${P(-2.9, y - 0.6)}Q${P(-2.4, y + 0.55)} ${P(-1.1, y + 0.5)}L${P(1.1, y + 0.5)}Q${P(2.4, y + 0.55)} ${P(2.9, y - 0.6)}`, s)),
    // working: focused
    mouth("tongue", true, true, (s, y) =>
      line(`M${P(-2.5, y)}Q${P(0, y + 1)} ${P(2.6, y - 0.25)}`, s) +
      path(`M${P(0.55, y + 0.45)}C${P(0.45, y + 2.85)} ${P(2.95, y + 2.95)} ${P(2.7, y + 0.15)}Z`, `fill="${TONGUE}" stroke="${INK}" stroke-width="${s ? 1.3 : 0.9}" stroke-linejoin="round"`) +
      (s ? "" : path(`M${P(1.6, y + 0.9)}L${P(1.7, y + 1.8)}`, ink(0.6)))),
    mouth("purse", false, false, (s, y) => line(`M${P(-1.5, y + 0.3)}Q${P(0, y - 0.5)} ${P(1.5, y + 0.3)}`, s) + (s ? "" : path(`M${P(1.9, y - 0.6)}L${P(1.5, y + 0.3)}`, ink(0.85)))),
    mouth("hmm", false, false, (s, y) => line(`M${P(-2.4, y + 0.2)}Q${P(-1.2, y - 0.75)} ${P(0, y + 0.1)}Q${P(1.2, y + 0.9)} ${P(2.4, y - 0.05)}`, s)),
    mouth("flat", false, false, (s, y) => line(`M${P(-2.1, y + 0.25)}L${P(2.1, y + 0.25)}`, s)),
    // needs you: alert
    mouth("oh", false, false, (s, y) => ellipse(0, y + 0.9, 1.25, 1.6, `fill="${INK}"`)),
    mouth("ah", false, false, (s, y) =>
      path(`M${P(-2.4, y - 0.5)}Q${P(0, y)} ${P(2.4, y - 0.5)}Q${P(2.15, y + 2.85)} ${P(0, y + 2.85)}Q${P(-2.15, y + 2.85)} ${P(-2.4, y - 0.5)}Z`, `fill="${INK}" stroke="${INK}" stroke-width="${s ? 1.2 : 0.8}" stroke-linejoin="round"`) +
      (s ? "" : path(`M${P(-1.3, y + 2.3)}Q${P(0, y + 0.95)} ${P(1.3, y + 2.3)}Q${P(0, y + 2.95)} ${P(-1.3, y + 2.3)}Z`, `fill="${TONGUE}"`))),
    mouth("o", false, false, (s, y) => ellipse(0, y + 1, 1.15, 1.3, ink(s ? 1.6 : 1.2))),
    // done: happy
    mouth("grin", true, false, (s, y) => {
      const outer = `M${P(-3.7, y - 0.9)}Q${P(0, y - 0.1)} ${P(3.7, y - 0.9)}Q${P(3.3, y + 3.45)} ${P(0, y + 3.5)}Q${P(-3.3, y + 3.45)} ${P(-3.7, y - 0.9)}Z`;
      const teeth = `M${P(-3.3, y - 0.45)}Q${P(0, y + 0.25)} ${P(3.3, y - 0.45)}L${P(3.1, y + 1)}Q${P(0, y + 1.6)} ${P(-3.1, y + 1)}Z`;
      return (
        path(outer, `fill="${INK}"`) +
        path(teeth, `fill="${WHITE}"`) +
        (s ? "" : path(`M${P(-1.45, y + 0.05)}L${P(-1.4, y + 1.35)}M${P(0, y + 0.25)}L${P(0, y + 1.55)}M${P(1.45, y + 0.05)}L${P(1.4, y + 1.35)}`, ink(0.55))) +
        path(outer, ink(s ? 1.4 : 1))
      );
    }),
    mouth("laugh", true, false, (s, y) => {
      const outer = `M${P(-3.2, y - 0.7)}Q${P(0, y - 0.1)} ${P(3.2, y - 0.7)}Q${P(3, y + 3.5)} ${P(0, y + 3.55)}Q${P(-3, y + 3.5)} ${P(-3.2, y - 0.7)}Z`;
      return (
        path(outer, `fill="${INK}"`) +
        path(`M${P(-1.9, y + 2.9)}Q${P(-0.2, y + 0.8)} ${P(1.9, y + 2.7)}Q${P(0, y + 3.45)} ${P(-1.9, y + 2.9)}Z`, `fill="${TONGUE}"`) +
        (s ? "" : path(`M${P(-2.5, y - 0.35)}Q${P(0, y + 0.15)} ${P(2.5, y - 0.35)}L${P(2.35, y + 0.35)}Q${P(0, y + 0.8)} ${P(-2.35, y + 0.35)}Z`, `fill="${WHITE}"`)) +
        path(outer, ink(s ? 1.4 : 1))
      );
    }),
    mouth("beam", false, false, (s, y) => line(`M${P(-3.5, y - 0.6)}Q${P(0, y + 3.3)} ${P(3.5, y - 0.6)}`, s, 1.3) + ticks(3.5, y - 0.6, s)),
    // failed: sheepish, never scary
    mouth("wobble", false, false, (s, y) =>
      line(`M${P(-2.9, y + 1.3)}C${P(-2.2, y - 0.4)} ${P(-1.1, y + 0.9)} ${P(0, y + 0.1)}C${P(1.1, y - 0.7)} ${P(2.2, y + 0.4)} ${P(2.9, y + 1.3)}`, s)),
    mouth("oops", false, false, (s, y) => line(`M${P(-2, y + 1.2)}Q${P(0, y - 0.9)} ${P(2, y + 1.2)}`, s)),
  ].map((m) => [m.id, m]),
);

/** The mouths each state chooses from (by seed, so two agents in one state still differ). */
/** What a new mascot picks from, per state. MOUTHS draws every mouth that ever shipped (kept looks
 * wear them): to retire one, take it out of here only. */
export const MOUTHS_FOR: Record<AgentState, readonly string[]> = {
  idle: ["smile", "soft", "cat", "content"],
  working: ["tongue", "purse", "hmm", "flat"],
  "needs-you": ["oh", "ah", "o"],
  done: ["grin", "laugh", "beam"],
  failed: ["wobble", "oops", "flat"],
};
