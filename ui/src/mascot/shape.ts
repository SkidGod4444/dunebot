// A mascot's body: a soft, puffy shape grown from the seed. Each shape is a signed distance field
// (circles, rounded boxes, petals, notches, smoothly joined), traced into an outline and smoothed into
// one closed path in the 48×48 box. The face gets the deepest spot inside it.
//
// Never a cloud (bumps only on top, a flat bottom), a ghost (a dome over a scalloped hem), a flame
// or a screen: those are refused here and the seed draws again.
import { rng, type Rng } from "./rng";
import { FACE_BOX } from "./parts";

export type ShapeFamily = "lumps" | "petals" | "notch" | "squircle" | "tail";
export const SHAPES: readonly ShapeFamily[] = ["lumps", "petals", "notch", "squircle", "tail"];

export type Vec = { x: number; y: number };

export type Body = {
  family: ShapeFamily;
  /** The outline: one closed path (M … C … Z) in the 48 box. */
  d: string;
  /** The smoothed outline's points, in order (what `d` passes through). */
  points: Vec[];
  /** Where the face goes, and its scale. */
  face: { x: number; y: number; s: number };
  /** Bounds: left, top, right, bottom. */
  box: [number, number, number, number];
  /** Where a sprout would grow: the top of the outline above the face. */
  crown: Vec;
  feet: boolean;
  /** Concave pockets in the top and bottom halves (no clouds, no ghosts). */
  pockets: { top: number; bottom: number };
};

export type Sdf = (x: number, y: number) => number;

// ---- distance-field pieces ---------------------------------------------------------------------
export const circle = (cx: number, cy: number, r: number): Sdf => (x, y) => Math.hypot(x - cx, y - cy) - r;
export const ellipse = (cx: number, cy: number, a: number, b: number): Sdf => (x, y) =>
  (Math.hypot((x - cx) / a, (y - cy) / b) - 1) * Math.min(a, b);
export const roundBox = (cx: number, cy: number, hx: number, hy: number, r: number): Sdf => (x, y) => {
  const qx = Math.abs(x - cx) - hx + r;
  const qy = Math.abs(y - cy) - hy + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
export const union = (k: number, ...fs: Sdf[]): Sdf => (x, y) => {
  let v = fs[0](x, y);
  for (let i = 1; i < fs.length; i++) v = smin(v, fs[i](x, y), k);
  return v;
};
export const cut = (k: number, f: Sdf, ...holes: Sdf[]): Sdf => (x, y) => {
  let v = f(x, y);
  for (const h of holes) v = -smin(-v, h(x, y), k);
  return v;
};

// Angles are taken in whole degrees from the integer stream, so every engine agrees on them.
const DEG = Math.PI / 180;
const deg = (r: Rng, a: number, b: number) => a + r.int(b - a + 1);

// ---- the families (drawn about 0,0, about 40 across) --------------------------------------------
function lumps(r: Rng): Sdf {
  const a = r.range(15, 19), b = r.range(13.5, 17.5);
  const parts: Sdf[] = [ellipse(0, 0, a, b)];
  const n = 1 + r.int(3);
  const angles: number[] = [];
  let upper = 0;
  for (let tries = 0; angles.length < n && tries < 30; tries++) {
    const t = deg(r, 0, 359);
    if (angles.some((u) => Math.abs(((t - u + 540) % 360) - 180) < 75)) continue;
    const up = Math.sin(t * DEG) < -0.3;
    if (up && upper >= 1) continue; // never a row of bumps along the top
    if (up) upper++;
    angles.push(t);
  }
  for (const t of angles) {
    const rad = Math.hypot(a * Math.cos(t * DEG), b * Math.sin(t * DEG));
    const d = rad * r.range(0.55, 0.78);
    parts.push(circle(d * Math.cos(t * DEG), d * Math.sin(t * DEG), r.range(6.5, 10)));
  }
  return union(r.range(5, 8), ...parts);
}

function tail(r: Rng): Sdf {
  const a = r.range(15, 18), b = r.range(14, 17);
  const side = r.chance(0.5) ? 1 : -1;
  const t = deg(r, 25, 65) * DEG; // down and out
  const d = Math.hypot(a * Math.cos(t), b * Math.sin(t)) * r.range(0.98, 1.12);
  const parts: Sdf[] = [ellipse(0, -1, a, b), circle(side * d * Math.cos(t), d * Math.sin(t), r.range(3.6, 5))];
  if (r.chance(0.5)) {
    const u = deg(r, 200, 340) * DEG; // one soft lump somewhere on the other side or top
    parts.push(circle(-side * Math.abs(Math.cos(u)) * a * 0.6, Math.sin(u) * b * 0.55, r.range(6.5, 8.5)));
  }
  return union(r.range(6.5, 8.5), ...parts);
}

function petals(r: Rng): Sdf {
  const k = r.pick([4, 4, 5, 5, 5, 6] as const);
  const rc = r.range(10.5, 13);
  const rp = r.range(7.2, 9.4);
  const ring = r.range(8.6, 11.2);
  const sx = k === 4 && r.chance(0.4) ? r.range(1.12, 1.28) : r.range(0.94, 1.08); // a bow tie, sometimes
  const sy = 1 / Math.sqrt(sx);
  const phase = k === 4 ? (r.chance(0.6) ? 45 : 0) + deg(r, -8, 8) : deg(r, 0, Math.round(360 / k) - 1);
  const parts: Sdf[] = [circle(0, 0, rc)];
  for (let i = 0; i < k; i++) {
    const t = (phase + (360 / k) * i) * DEG;
    parts.push(circle(ring * sx * Math.cos(t), ring * sy * Math.sin(t), rp));
  }
  return union(r.range(1.6, 3.4), ...parts);
}

function notch(r: Rng): Sdf {
  const hx = r.range(15.5, 18.5), hy = r.range(13.5, 17);
  const core = r.chance(0.6) ? roundBox(0, 0, hx, hy, Math.min(hx, hy) * r.range(0.5, 0.72)) : ellipse(0, 0, hx * 1.04, hy * 1.04);
  const rn = r.range(5, 7.2);
  const y = r.range(3.5, 8);
  const side = r.chance(0.5) ? 1 : -1;
  const at = hx + rn * 0.3;
  const holes: Sdf[] = r.chance(0.45)
    ? [circle(side * at, -y, rn), circle(-side * at, y, rn)] // an S: high on one side, low on the other
    : [circle(side * at, (r.chance(0.5) ? 1 : -1) * y, rn)]; // a C
  return cut(r.range(2, 3.2), core, ...holes);
}

function squircle(r: Rng): Sdf {
  const hx = r.range(14.5, 18), hy = r.range(13.5, 17);
  const body = roundBox(0, 0, hx, hy, Math.min(hx, hy) * r.range(0.52, 0.76));
  if (!r.chance(0.4)) return body;
  const t = deg(r, 0, 359) * DEG;
  return union(6, body, circle(Math.cos(t) * hx * 0.75, Math.sin(t) * hy * 0.75, r.range(6, 8)));
}

const MAKERS: Record<ShapeFamily, (r: Rng) => Sdf> = { lumps, petals, notch, squircle, tail };

// ---- tracing: marching squares over the field, the largest loop kept ----------------------------
const G = 0.4, N = 151, O = -30; // a 60 × 60 grid, 0.4 apart

function trace(f: Sdf): Vec[][] | null {
  const v = new Float64Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) v[j * N + i] = f(O + i * G, O + j * G);
  for (let i = 0; i < N; i++) {
    if (v[i] < 0 || v[(N - 1) * N + i] < 0 || v[i * N] < 0 || v[i * N + N - 1] < 0) return null; // off the grid
  }
  const at = new Map<number, Vec>();
  const links = new Map<number, number[]>();
  // Edge keys: 2·(j·N + i) for the edge to the right of (i, j), +1 for the edge below it.
  const point = (key: number) => {
    let p = at.get(key);
    if (p) return p;
    const c = key >> 1, i = c % N, j = (c - i) / N;
    const i2 = key & 1 ? i : i + 1, j2 = key & 1 ? j + 1 : j;
    const f0 = v[j * N + i], f1 = v[j2 * N + i2];
    const t = f0 / (f0 - f1);
    p = { x: O + (i + (i2 - i) * t) * G, y: O + (j + (j2 - j) * t) * G };
    at.set(key, p);
    return p;
  };
  const link = (a: number, b: number) => {
    point(a), point(b);
    (links.get(a) ?? links.set(a, []).get(a)!).push(b);
    (links.get(b) ?? links.set(b, []).get(b)!).push(a);
  };
  for (let j = 0; j < N - 1; j++)
    for (let i = 0; i < N - 1; i++) {
      const a = v[j * N + i], b = v[j * N + i + 1], c = v[(j + 1) * N + i + 1], d = v[(j + 1) * N + i];
      const top = 2 * (j * N + i), left = top + 1, bottom = 2 * ((j + 1) * N + i), right = 2 * (j * N + i + 1) + 1;
      const s = (a < 0 ? 1 : 0) | (b < 0 ? 2 : 0) | (c < 0 ? 4 : 0) | (d < 0 ? 8 : 0);
      if (s === 0 || s === 15) continue;
      if (s === 5 || s === 10) {
        const mid = (a + b + c + d) / 4 < 0;
        if ((s === 5) === mid) link(top, right), link(bottom, left);
        else link(left, top), link(right, bottom);
        continue;
      }
      const e: number[] = [];
      if ((a < 0) !== (b < 0)) e.push(top);
      if ((b < 0) !== (c < 0)) e.push(right);
      if ((d < 0) !== (c < 0)) e.push(bottom);
      if ((a < 0) !== (d < 0)) e.push(left);
      link(e[0], e[1]);
    }
  const loops: Vec[][] = [];
  const seen = new Set<number>();
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const loop: Vec[] = [];
    let prev = -1, cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(at.get(cur)!);
      const [n1, n2] = links.get(cur)!;
      const nx = n1 !== prev ? n1 : n2;
      prev = cur;
      cur = nx;
    }
    loops.push(loop);
  }
  return loops;
}

const area = (p: Vec[]) => {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
};

/** Points every `step` along a closed polyline. */
function resample(p: Vec[], step: number): Vec[] {
  const len: number[] = [0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    len.push(len[i] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = len[p.length];
  const n = Math.max(24, Math.round(total / step));
  const out: Vec[] = [];
  let k = 0;
  for (let s = 0; s < n; s++) {
    const want = (total * s) / n;
    while (len[k + 1] < want) k++;
    const a = p[k], b = p[(k + 1) % p.length];
    const t = (want - len[k]) / (len[k + 1] - len[k] || 1);
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

export const r2 = (v: number) => {
  const x = Math.round(v * 100) / 100;
  return Object.is(x, -0) ? "0" : String(x);
};

/** A closed Catmull-Rom curve through the points, as cubic Béziers. */
function curve(p: Vec[]): string {
  const n = p.length;
  let d = `M${r2(p[0].x)} ${r2(p[0].y)}`;
  for (let i = 0; i < n; i++) {
    const p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n];
    d +=
      `C${r2(p1.x + (p2.x - p0.x) / 6)} ${r2(p1.y + (p2.y - p0.y) / 6)} ` +
      `${r2(p2.x - (p3.x - p1.x) / 6)} ${r2(p2.y - (p3.y - p1.y) / 6)} ${r2(p2.x)} ${r2(p2.y)}`;
  }
  return d + "Z";
}

// ---- inside, and how deep ----------------------------------------------------------------------
export function inside(p: Vec[], x: number, y: number) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i], b = p[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** How far (x, y) is inside the outline: negative when outside. */
export function depth(p: Vec[], x: number, y: number) {
  let m = Infinity;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[j], b = p[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(a.x + dx * t - x, a.y + dy * t - y));
  }
  return inside(p, x, y) ? m : -m;
}

/** The face's outline points (its box with rounded corners), at scale s about (cx, cy). */
export function faceRing(cx: number, cy: number, s: number): Vec[] {
  const { x0, y0, x1, y1 } = FACE_BOX, rr = 3.5;
  const out: Vec[] = [];
  const corners = [
    [x1 - rr, y0 + rr, -90], [x1 - rr, y1 - rr, 0], [x0 + rr, y1 - rr, 90], [x0 + rr, y0 + rr, 180],
  ] as const;
  for (const [x, y, a0] of corners)
    for (let k = 0; k <= 3; k++) {
      const t = (a0 + k * 30) * DEG;
      out.push({ x: cx + s * (x + rr * Math.cos(t)), y: cy + s * (y + rr * Math.sin(t)) });
    }
  // and points along the straight sides
  for (let t = 0.25; t < 1; t += 0.25) {
    out.push({ x: cx + s * (x0 + (x1 - x0) * t), y: cy + s * y0 }, { x: cx + s * (x0 + (x1 - x0) * t), y: cy + s * y1 });
    out.push({ x: cx + s * x0, y: cy + s * (y0 + (y1 - y0) * t) }, { x: cx + s * x1, y: cy + s * (y0 + (y1 - y0) * t) });
  }
  return out;
}

/** Concave pockets: runs of the outline well inside its convex hull, counted above and below the middle. */
function pocketsOf(p: Vec[], midY: number) {
  // convex hull (monotone chain)
  const s = [...p].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Vec, a: Vec, b: Vec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Vec[] = [], hi: Vec[] = [];
  for (const q of s) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = s.length - 1; i >= 0; i--) {
    const q = s[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  const gap = p.map((q) => Math.max(0, depth(hull, q.x, q.y)));
  let top = 0, bottom = 0;
  // walk from a point on the hull so runs don't wrap
  const start = gap.findIndex((g) => g < 0.3);
  let run: number[] = [];
  const flush = () => {
    if (run.length) {
      const deepest = run.reduce((m, i) => (gap[i] > gap[m] ? i : m), run[0]);
      if (gap[deepest] > 1.2) {
        const dy = p[deepest].y - midY;
        if (dy < -3) top++;
        else if (dy > 3) bottom++;
      }
    }
    run = [];
  };
  for (let k = 0; k < p.length; k++) {
    const i = (start + k) % p.length;
    if (gap[i] >= 0.3) run.push(i);
    else flush();
  }
  flush();
  return { top, bottom };
}

// ---- a body from a seed ------------------------------------------------------------------------
const MARGIN = 1.6; // the face stays this far inside the outline
const cache = new Map<string, Body>();

/** The body for a seed (kept, so a crew isn't redrawn from scratch; `fresh` skips the keeping). */
export function bodyOf(seed: string, fresh = false): Body {
  const hit = fresh ? undefined : cache.get(seed);
  if (hit) return hit;
  const r0 = rng(`${seed}/shape`);
  const family = SHAPES[r0.int(SHAPES.length)];
  const feet = r0.chance(0.22);
  let body: Body | null = null;
  // Most seeds take one or two draws; a few need more. After 40, a plain round body (always fits).
  for (let n = 0; !body && n < 40; n++) body = attempt(`${seed}/shape/${n}`, n < 12 ? family : SHAPES[n % SHAPES.length], feet);
  if (!body) {
    SHAPE_STATS.plain++;
    body = attempt(`${seed}/shape/plain`, "lumps", false, () => ellipse(0, 0, 17.5, 16.5))!;
  }
  if (fresh) return body;
  if (cache.size > 2000) cache.clear();
  cache.set(seed, body);
  return body;
}

/** What the drawing refused, and how often (for checks; it never changes a drawing). */
export const SHAPE_STATS = { draws: 0, loops: 0, cloud: 0, ghost: 0, face: 0, plain: 0 };

/** A field's outline fitted to the 48 box (bottom at y 45, centred, at most 43 across or tall), or
 * null unless it is one closed loop (no hole, no island, not off the grid). */
export function outlineOf(f: Sdf): { points: Vec[]; box: Body["box"] } | null {
  const loops = trace(f);
  if (!loops || loops.length !== 1) return null;
  let raw = loops[0];
  if (area(raw) < 0) raw = raw.reverse();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of raw) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  const s = 43 / Math.max(x1 - x0, y1 - y0);
  const tx = 24 - ((x0 + x1) / 2) * s, ty = 45 - y1 * s;
  return {
    points: resample(raw.map((p) => ({ x: p.x * s + tx, y: p.y * s + ty })), 2),
    box: [x0 * s + tx, y0 * s + ty, x1 * s + tx, y1 * s + ty],
  };
}

/** A cloud (bumps only along the top) or a ghost (a dome over a scalloped hem), or neither. */
export function lookalike(points: Vec[], box: Body["box"]): "cloud" | "ghost" | null {
  const { top, bottom } = pocketsOf(points, (box[1] + box[3]) / 2);
  return top >= 2 && bottom === 0 ? "cloud" : bottom >= 2 && top === 0 ? "ghost" : null;
}

function attempt(seed: string, family: ShapeFamily, feet: boolean, make: (r: Rng) => Sdf = MAKERS[family]): Body | null {
  SHAPE_STATS.draws++;
  const r = rng(seed);
  let f = make(r);
  if (feet) {
    // two small nubs under the body: find its bottom a third of the way out each side
    const base = f;
    const nubs: Sdf[] = [];
    for (const side of [-1, 1]) {
      const x = side * r.range(6.5, 8.5);
      let y = 0;
      while (y < 28 && base(x, y) < 0) y += 0.25;
      nubs.push(circle(x, y - 1.4, r.range(2.6, 3.2)));
    }
    f = union(1.8, base, ...nubs);
  }
  const out = outlineOf(f);
  if (!out) return SHAPE_STATS.loops++, null;
  const { points, box } = out;
  const like = lookalike(points, box);
  if (like) return SHAPE_STATS[like]++, null;
  const face = place(points, box);
  if (!face) return SHAPE_STATS.face++, null;
  // the crown: the outline's highest point near the face's column
  let crown = { x: face.x, y: Infinity };
  for (const p of points) if (Math.abs(p.x - face.x) < 3 && p.y < crown.y) crown = { x: p.x, y: p.y };
  return { family, d: curve(points), points, face, box, crown, feet, pockets: pocketsOf(points, (box[1] + box[3]) / 2) };
}

/** The face's spot: deep enough inside, as near the upper middle as it can be. */
function place(points: Vec[], box: Body["box"]) {
  const ix = (box[0] + box[2]) / 2, iy = box[1] + (box[3] - box[1]) * 0.5;
  for (const s of [1.16, 1.08, 1, 0.94, 0.88]) {
    let best: { x: number; y: number; score: number } | null = null;
    // deep enough everywhere (else null), then the nearer the upper middle the better
    const score = (x: number, y: number) => {
      let m = Infinity;
      for (const q of faceRing(x, y, s)) {
        m = Math.min(m, depth(points, q.x, q.y));
        if (m < MARGIN) return null;
      }
      return Math.min(m, MARGIN + 1.5) - 0.06 * Math.hypot(x - ix, y - iy);
    };
    for (let y = iy - 6; y <= iy + 4; y += 1)
      for (let x = ix - 6; x <= ix + 6; x += 1) {
        const v = score(x, y);
        if (v !== null && (!best || v > best.score)) best = { x, y, score: v };
      }
    if (best) {
      const b = best;
      for (let y = b.y - 0.5; y <= b.y + 0.5; y += 0.25)
        for (let x = b.x - 0.5; x <= b.x + 0.5; x += 0.25) {
          const v = score(x, y);
          if (v !== null && v > best.score) best = { x, y, score: v };
        }
      return { x: Math.round(best.x * 100) / 100, y: Math.round(best.y * 100) / 100, s };
    }
  }
  return null;
}
