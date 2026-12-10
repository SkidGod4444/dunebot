// Mascots: one per agent, grown from its id (ui/src/mascot). The same id always gives the same one;
// every state draws a sound SVG; the face stays inside the body; the ink on it stays readable.
// Runs bare, with no window or DOM, which is itself a check: the module needs neither.
// `bun scripts/check_mascot.ts`
import { mascotSvg, traitsOf, faceOf, mouthOf, onTile, STATES, lookOf, isLook, repairLook, type Look } from "../ui/src/mascot/mascot";
import { savedLook, forgetKept, keptLooks } from "../ui/src/mascot/saved";
import { gazeStep, blinkStep } from "../ui/src/mascot/live";
import { rng } from "../ui/src/mascot/rng";
import { bodyOf, circle, lookalike, outlineOf, roundBox, SHAPES, union } from "../ui/src/mascot/shape";
import { hash } from "../ui/src/mascot/rng";
import { coloursOf, contrast, HUES, INK, WHITE } from "../ui/src/mascot/palette";
import { drawEyes, EYE_FAMILIES, EYES_DRAWN, FACE_BOX, MOUTHS, MOUTHS_FOR } from "../ui/src/mascot/parts";

let failed = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failed++;
};
/** Runs `fn` over every case and reports the first few that fail. */
const every = <T,>(name: string, cases: T[], fn: (c: T) => string | null) => {
  const bad: string[] = [];
  for (const c of cases) {
    const why = fn(c);
    if (why) bad.push(why);
  }
  check(`${name} (${cases.length})`, bad.slice(0, 3), []);
};

// Two agents as they look now (ids as the core makes them), so an update can't quietly give every
// agent a new look. Change these only on purpose.
const PIN: Record<string, unknown> = {
  "3f2a9c4e7b1d4e0a8c6f5b2d9e1a7c30": { shape: "squircle", colour: "#F73D8C", tile: "#F0AFC2", eyeFamily: "bean", feet: true, outline: "fc7462cb" },
  a81c55e0f39b4c21b7d0e6f4c2a9b813: { shape: "lumps", colour: "#FF5355", tile: "#F4B0AB", eyeFamily: "lidded", feet: false, outline: "d5f3c169" },
};

const SEEDS = Array.from({ length: 500 }, (_, i) => `${(Math.imul(i + 1, 2654435761) >>> 0).toString(16)}-${i}`);
const VARIANTS = [{}, { size: 20 }, { main: true }, { tile: true, size: 40 }, { tile: true, size: 20, main: true }];

// ---- the same seed, the same mascot ------------------------------------------------------------
check("traits: the same every time", traitsOf("abc"), traitsOf("abc"));
every("a body drawn afresh is the one kept", SEEDS.slice(0, 60), (s) => (bodyOf(s, true).d === bodyOf(s).d ? null : s));
every("every state, drawn twice: the same", SEEDS.slice(0, 60), (s) =>
  STATES.every((st) => mascotSvg(s, st, { main: true }) === mascotSvg(s, st, { main: true })) ? null : s);
check("seeds a letter apart: different mascots", new Set(["agent-1", "agent-2", "agent-3", "agent-4"].map((s) => JSON.stringify(traitsOf(s)))).size, 4);
{
  const id = "4b1d7c0e-reroll";
  const rolls = Array.from({ length: 8 }, (_, n) => traitsOf(n ? `${id}:${n}` : id));
  check("a reroll is a new mascot (8 rolls, 8 looks)", new Set(rolls.map((t) => `${t.shape}${t.colour}${t.eyeFamily}`)).size, 8);
}
// Pinned: an agent keeps its look across updates. Change these only on purpose (every agent changes).
for (const [id, want] of Object.entries(PIN)) check(`pinned: ${id.slice(0, 8)}… keeps its look`, { ...traitsOf(id), outline: hash(bodyOf(id).d).toString(16) }, want);

// ---- variety -----------------------------------------------------------------------------------
const traits = SEEDS.map(traitsOf);
check("every shape family turns up", [...new Set(traits.map((t) => t.shape))].sort(), [...SHAPES].sort());
check("every eye family turns up", [...new Set(traits.map((t) => t.eyeFamily))].sort(), EYE_FAMILIES.map(([f]) => f).sort());
check("every hue family turns up", new Set(SEEDS.map((s) => coloursOf(s).hue)).size, HUES.length);
check("every mouth turns up", [...new Set(SEEDS.flatMap((s) => STATES.map((st) => mouthOf(s, st))))].sort(), Object.keys(MOUTHS).sort());
check("no plain dot eyes (too close to a well-known blob set)", traits.some((t) => (t.eyeFamily as string) === "dots"), false);

// ---- sound SVG -------------------------------------------------------------------------------------
/** A strict check of the little XML these strings use: tags nest and close, attributes are quoted, numbers are numbers, references resolve. */
function svgProblem(svg: string): string | null {
  if (!svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" ')) return "doesn't start as an SVG";
  if (/NaN|undefined|Infinity|null|\[object/.test(svg)) return "a broken value";
  const stack: string[] = [];
  const ids = new Set<string>();
  const refs: string[] = [];
  const tag = /<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z][\w:-]*="[^"<>]*")*)\s*(\/?)>/y;
  let i = 0;
  while (i < svg.length) {
    if (svg[i] !== "<") {
      const next = svg.indexOf("<", i);
      const text = svg.slice(i, next < 0 ? svg.length : next);
      if (text.trim()) return `stray text "${text.slice(0, 20)}"`;
      i = next < 0 ? svg.length : next;
      continue;
    }
    tag.lastIndex = i;
    const m = tag.exec(svg);
    if (!m) return `a bad tag at ${i}: ${svg.slice(i, i + 40)}`;
    const [all, close, name, attrs, self] = m;
    if (close) {
      if (stack.pop() !== name) return `</${name}> closes the wrong tag`;
    } else {
      const seen = new Set<string>();
      for (const [, k, v] of attrs.matchAll(/([a-zA-Z][\w:-]*)="([^"]*)"/g)) {
        if (seen.has(k)) return `${name} has ${k} twice`;
        seen.add(k);
        if (/&(?!#\d+;)/.test(v)) return "an unescaped &";
        if (k === "id") ids.add(v);
        if (k === "href") refs.push(v.slice(1));
        for (const [, r] of v.matchAll(/url\(#([^)]+)\)/g)) refs.push(r);
        if (k === "d" && !/^M[-\d. ]+(?:[MLQCAZ][-\d. ]*)+$/.test(v.replace(/\s+/g, " "))) return `a bad path: ${v.slice(0, 40)}`;
        if (k === "d" && v.match(/-?\d*\.?\d+/g)!.some((n) => !Number.isFinite(+n))) return "a bad number in a path";
        if (["cx", "cy", "r", "rx", "ry", "width", "height", "stroke-width", "x", "y"].includes(k) && !/^-?\d*\.?\d+%?$/.test(v)) return `${k}="${v}"`;
      }
      if (!self) stack.push(name);
    }
    i += all.length;
  }
  if (stack.length) return `unclosed: ${stack.join(",")}`;
  const missing = refs.filter((r) => !ids.has(r));
  if (missing.length) return `refers to missing #${missing[0]}`;
  return null;
}
const cases = SEEDS.flatMap((s) => STATES.flatMap((st) => VARIANTS.map((v) => ({ s, st, v }))));
every("every state, every variant: a sound SVG", cases, ({ s, st, v }) => {
  const svg = mascotSvg(s, st, v);
  const p = svgProblem(svg);
  if (p) return `${s} ${st} ${JSON.stringify(v)}: ${p}`;
  if (!svg.includes(`data-state="${st}"`)) return `${s} ${st}: no data-state`;
  if (!["hm-body", "hm-eyes", "hm-mouth"].every((c) => svg.includes(`class="${c}"`))) return `${s} ${st}: a part's class is missing`;
  if ("main" in v && !(svg.includes('class="hm-sprout"') && svg.includes('class="hm-bud"'))) return `${s} ${st}: the main agent's sprout is missing`;
  if (svg.length > 9000) return `${s} ${st}: ${svg.length} bytes`;
  return null;
});
{
  const svg = mascotSvg(`"><script>alert(1)</script>`, "idle", { title: `Bob's <b>"bot"</b> & co` });
  check("a seed never reaches the SVG", svg.includes("script"), false);
  check("a title is escaped", svg.includes('aria-label="Bob&#39;s &#60;b&#62;&#34;bot&#34;&#60;/b&#62; &#38; co"'), true);
  check("and still sound", svgProblem(svg), null);
}
check("one id per drawing: a mascot in two states on one page don't share ids",
  mascotSvg("x", "idle").match(/id="([^"]+)-b"/)![1] !== mascotSvg("x", "done").match(/id="([^"]+)-b"/)![1], true);

// ---- the face stays inside the body ------------------------------------------------------------
type Pt = { x: number; y: number };
/** The body's outline, read back from the SVG and flattened. */
function outline(svg: string): Pt[] {
  const d = svg.match(/<path id="[^"]+-b" d="([^"]+)"/)![1];
  const nums = d.match(/-?\d*\.?\d+/g)!.map(Number);
  const pts: Pt[] = [];
  let x = nums[0], y = nums[1];
  for (let i = 2; i + 5 < nums.length; i += 6) {
    const [a, b, c, e, f, g] = nums.slice(i, i + 6);
    for (let k = 1; k <= 8; k++) {
      const t = k / 8, u = 1 - t;
      pts.push({ x: u * u * u * x + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * f, y: u * u * u * y + 3 * u * u * t * b + 3 * u * t * t * e + t * t * t * g });
    }
    x = f, y = g;
  }
  return pts;
}
function depthIn(poly: Pt[], p: Pt) {
  let inside = false, m = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = a.x - b.x, dy = a.y - b.y;
    const t = Math.max(0, Math.min(1, ((p.x - b.x) * dx + (p.y - b.y) * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(b.x + dx * t - p.x, b.y + dy * t - p.y));
  }
  return inside ? m : -m;
}
const ring = ([x0, y0, x1, y1]: number[]) => {
  const out: Pt[] = [];
  for (let k = 0; k <= 6; k++) {
    const t = k / 6;
    out.push({ x: x0 + (x1 - x0) * t, y: y0 }, { x: x0 + (x1 - x0) * t, y: y1 }, { x: x0, y: y0 + (y1 - y0) * t }, { x: x1, y: y0 + (y1 - y0) * t });
  }
  return out;
};
every("every part stays in the face's box", [
  ...EYE_FAMILIES.flatMap(([f]) => STATES.flatMap((st) => [false, true].map((small) => ({ name: `${f} ${st}${small ? " small" : ""}`, box: drawEyes(f, st, { small, lid: "#000000", body: "#FFFFFF", look: { x: 0.3, y: 0.2 } }).box })))),
  ...EYE_FAMILIES.map(([f]) => ({ name: `${f} looking far`, box: drawEyes(f, "idle", { small: false, lid: "#000000", body: "#FFFFFF", look: { x: -0.3, y: -0.2 } }).box })),
  ...Object.values(MOUTHS).flatMap((m) => [false, true].map((small) => ({ name: `mouth ${m.id}`, box: m.draw(small).box }))),
], ({ name, box: [x0, y0, x1, y1] }) => (x0 >= FACE_BOX.x0 && y0 >= FACE_BOX.y0 && x1 <= FACE_BOX.x1 && y1 <= FACE_BOX.y1 ? null : `${name}: ${[x0, y0, x1, y1]}`));
every("the face is inside the body, clear of its edge, in every state", SEEDS, (s) => {
  const svg = mascotSvg(s, "idle");
  const poly = outline(svg);
  const [, fx, fy, fs] = svg.match(/class="hm-face" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)"/)!.map(Number);
  for (const st of STATES) {
    const f = faceOf(s, st);
    for (const box of [f.eyes.box, f.mouth.box])
      for (const p of ring(box)) {
        const d = depthIn(poly, { x: fx + fs * p.x, y: fy + fs * p.y });
        if (d < 1) return `${s} ${st}: the face is ${d.toFixed(2)} from the edge`;
      }
  }
  return null;
});
every("the body fits the 48 box, one closed outline", SEEDS, (s) => {
  const svg = mascotSvg(s, "idle");
  const d = svg.match(/<path id="[^"]+-b" d="([^"]+)"/)![1];
  if ((d.match(/M/g) ?? []).length !== 1 || (d.match(/Z/g) ?? []).length !== 1) return `${s}: not one outline`;
  const poly = outline(svg);
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  return Math.min(...xs) >= 0.5 && Math.min(...ys) >= 0.5 && Math.max(...xs) <= 47.5 && Math.max(...ys) <= 47.5 ? null : `${s}: outside the box`;
});
every("on a tile, the face is inside the tile", SEEDS, (s) => {
  const svg = mascotSvg(s, "needs-you", { tile: true, main: true });
  const [, tx, ty, k] = svg.match(/<g transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)">/)!.map(Number);
  const [, fx, fy, fs] = svg.match(/class="hm-face" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)"/)!.map(Number);
  const f = faceOf(s, "needs-you");
  for (const p of [...ring(f.eyes.box), ...ring(f.mouth.box)]) {
    const x = tx + k * (fx + fs * p.x), y = ty + k * (fy + fs * p.y);
    // the tile: 48 square, corners rounded 11; keep 2 clear of its edge
    const cx = Math.min(Math.max(x, 11), 37), cy = Math.min(Math.max(y, 11), 37);
    if (Math.hypot(x - cx, y - cy) > 9 || x < 2 || y < 2 || x > 46 || y > 46) return `${s}: face at ${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return null;
});

{
  const tiles = SEEDS.flatMap((s) => [false, true].map((main) => {
    const { k, tx, ty } = onTile(bodyOf(s), main);
    const [x0, y0, x1, y1] = bodyOf(s).box;
    return { s, main, l: tx + k * x0, r: tx + k * x1, t: ty + k * y0, b: ty + k * y1 };
  }));
  every("on a tile, the character runs off the bottom", tiles, (t) => (t.b > 48 ? null : `${t.s}: ${t.b.toFixed(1)}`));
  every("on a tile, the main agent's sprout has room above", tiles.filter((t) => t.main), (t) => (t.t >= 11 ? null : `${t.s}: top at ${t.t.toFixed(1)}`));
  const both = tiles.filter((t) => !t.main && t.l < 0 && t.r > 48).length / (tiles.length / 2);
  check(`on a tile, most run off both sides too (${Math.round(both * 100)}%; narrow ones keep their top instead)`, both >= 0.7, true);
}

// ---- never a cloud, a ghost, or someone else's character --------------------------------------
{
  // the lookalike test itself, on shapes made to look like one
  const like = (f: Parameters<typeof outlineOf>[0]) => {
    const o = outlineOf(f)!;
    return lookalike(o.points, o.box);
  };
  check("a cloud is seen as one", like(union(1.5, roundBox(0, 6, 19, 7, 6), circle(-11, 0, 6.5), circle(0, -4, 8), circle(11, 0, 6.5))), "cloud");
  check("a ghost is seen as one", like(union(2, circle(0, -6, 14), roundBox(0, 4, 14, 9, 1), circle(-9.5, 13, 4.6), circle(0, 13, 4.6), circle(9.5, 13, 4.6))), "ghost");
  check("a flower is neither", like(union(2, circle(0, 0, 11), ...[0, 72, 144, 216, 288].map((a) => circle(10 * Math.cos((a * Math.PI) / 180), 10 * Math.sin((a * Math.PI) / 180), 8)))), null);
  check("a plain blob is neither", like(circle(0, 0, 18)), null);
}
every("no cloud (bumps only on top) and no ghost (a scalloped hem only)", SEEDS, (s) => {
  const { top, bottom } = bodyOf(s).pockets;
  return (top >= 2 && bottom === 0) || (bottom >= 2 && top === 0) ? `${s}: ${top} up, ${bottom} down` : null;
});
check("no smirk: no one-sided mouth while idle or waiting", [...MOUTHS_FOR.idle, ...MOUTHS_FOR["needs-you"]].filter((id) => MOUTHS[id].asymmetric), []);
every("never a heavy half-lid glancing aside over a one-sided mouth", SEEDS.flatMap((s) => STATES.map((st) => ({ s, st }))), ({ s, st }) => {
  const f = faceOf(s, st);
  return f.eyes.meta.lid >= 0.35 && Math.abs(f.eyes.meta.gazeX) >= 0.4 && MOUTHS[f.mouthId].asymmetric ? `${s} ${st}` : null;
});
check("big cartoon mouths only for strong moments", Object.entries(MOUTHS_FOR).filter(([st, ids]) => (st === "idle" || st === "needs-you") && ids.some((id) => MOUTHS[id].strong)), []);

// ---- colour: vivid, and the ink always reads -----------------------------------------------------
every("black ink on the body: contrast 4.5:1 or more (WCAG AA)", SEEDS, (s) => {
  const c = coloursOf(s);
  const k = contrast(c.body, INK);
  return k >= 4.5 && /^#[0-9A-F]{6}$/.test(c.body) ? null : `${s} ${c.hue} ${c.body}: ${k.toFixed(2)}`;
});
check("eye whites against the ink", contrast(WHITE, INK) >= 15, true);
every("the heavy lid stands apart from the eye white", SEEDS, (s) => {
  const c = coloursOf(s);
  return contrast(c.lid, WHITE) >= 1.5 ? null : `${s}: ${c.lid}`;
});
every("vivid: chroma kept (cream aside)", SEEDS, (s) => {
  const c = coloursOf(s);
  return c.hue === "cream" || c.hue === "pink" || c.hue === "periwinkle" || c.hue === "lilac" || c.base.c >= 0.09 ? null : `${s} ${c.hue}: ${c.base.c}`;
});

// ---- kept: a saved look is drawn as saved, so a later design change reaches new agents only --------
every("a look survives being saved (JSON) and draws the very same mascot", SEEDS.slice(0, 120), (s) => {
  const back = JSON.parse(JSON.stringify(lookOf(s)));
  if (!isLook(back, s)) return `${s}: not a look after saving`;
  return STATES.every((st) => mascotSvg(back, st, { size: 48 }) === mascotSvg(s, st, { size: 48 })) ? null : `${s}: drawn differently`;
});
every("every look this code makes passes its own guard", SEEDS, (s) => (isLook(lookOf(s), s) ? null : s));
const good = lookOf("guarded");
const bent = (f: (l: Look) => void) => {
  const l = JSON.parse(JSON.stringify(good));
  f(l);
  return isLook(l, "guarded");
};
check(
  "a saved look that isn't exactly a look is refused (it goes into the page as markup)",
  [
    bent((l) => (l.body.d = `${l.body.d}"/><script>x()</script><path d="M0 0Z`)),
    bent((l) => (l.colours.body = "red;fill:url(x)")),
    bent((l) => ((l as { eyeFamily: string }).eyeFamily = "dots")),
    bent((l) => (l.mouths.failed = "grimace")),
    bent((l) => (l.seed = "someone-else")),
    bent((l) => (l.v = 2 as 1)),
    bent((l) => (l.body.face.s = Number.NaN)),
    bent(() => {}),
  ],
  [false, false, false, false, false, false, false, true],
);

// Agents keep their faces for good, so every part that ever shipped stays drawn. To retire one, take it
// out of what new mascots pick from (EYE_FAMILIES, MOUTHS_FOR) only. Add to these lists, never take away.
const SHIPPED_EYES = ["lidded", "pie", "googly", "bean", "brow", "cheeky", "spark"] as const;
const SHIPPED_MOUTHS = ["smile", "soft", "cat", "content", "tongue", "purse", "hmm", "flat", "oh", "ah", "o", "grin", "laugh", "beam", "wobble", "oops"];
check(
  "every eye and mouth that ever shipped is still drawn (kept faces wear them)",
  [SHIPPED_EYES.filter((f) => !EYES_DRAWN.includes(f)), SHIPPED_MOUTHS.filter((m) => !MOUTHS[m])],
  [[], []],
);
every("…in every state, at both sizes", [...SHIPPED_EYES], (f) =>
  STATES.flatMap((st) => [false, true].map((small) => drawEyes(f, st, { small, lid: "#123456", body: "#654321", look: { x: 0, y: 0 } }).svg)).every((svg) => svg.length > 20) ? null : f,
);
check(
  "what new mascots pick from is all drawn",
  [EYE_FAMILIES.every(([f]) => EYES_DRAWN.includes(f)), Object.values(MOUTHS_FOR).flat().every((m) => !!MOUTHS[m])],
  [true, true],
);
check(
  "a kept look wearing a part out of today's mix (a mouth from another state, a colour no longer offered) is drawn as kept",
  [bent((l) => (l.mouths.idle = "tongue")), bent((l) => (l.colours.hue = "retired-hue"))],
  [true, true],
);
{
  // a part gone from the code (forbidden above, but if it happens): only that part chosen anew
  const old = JSON.parse(JSON.stringify(good));
  old.eyeFamily = "dots";
  old.mouths.failed = "grimace";
  const fixed = repairLook(old, "guarded");
  check(
    "a kept look missing a part: repaired, its shape, colours and other parts kept",
    fixed && [fixed.body.d === good.body.d, fixed.colours.body === good.colours.body, fixed.eyeFamily, fixed.mouths.failed, fixed.mouths.idle, isLook(fixed, "guarded")],
    [true, true, good.eyeFamily, good.mouths.failed, good.mouths.idle, true],
  );
  check(
    "a record broken past that (markup in the outline, another agent's) isn't repaired",
    [repairLook({ ...old, body: { ...old.body, d: "M0 0Z<script>" } }, "guarded"), repairLook(old, "someone-else"), repairLook("{not a look", "guarded")],
    [null, null, null],
  );
}
// The core keeps looks (core/src/store.rs looks; its own test checks the first drawn stays): here, a
// stand-in for it, and a window's own storage holding a look from before the core kept them.
const core = () => {
  const kept = new Map<string, string>();
  const asked: string[] = [];
  const keep = async (id: string, look: Look) => {
    asked.push(id);
    if (id.startsWith("gone")) throw new Error(`no chat or bot "${id}"`);
    if (!kept.has(id)) kept.set(id, JSON.stringify(look)); // the first stays (store.rs keep_look)
    return JSON.parse(kept.get(id)!);
  };
  return { kept, asked, keep, all: () => Object.fromEntries([...kept].map(([k, v]) => [k, JSON.parse(v)])) };
};
const page = (items: Record<string, string> = {}) => {
  const m = new Map(Object.entries(items));
  return { m, store: { getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) } };
};
const settle = () => new Promise((r) => setTimeout(r, 0));
{
  const c = core();
  forgetKept();
  keptLooks({}, c.keep);
  savedLook("agent-a", null);
  await settle();
  check("first drawn: the core keeps its look", c.kept.has("agent-a"), true);
  // what an older design chose, kept before a change here: it stays, in every window from then on
  const older = { ...lookOf("agent-a"), colours: { ...lookOf("agent-a").colours, body: "#123456" }, eyeFamily: "pie" as const };
  c.kept.set("agent-a", JSON.stringify(older));
  forgetKept();
  keptLooks(c.all(), c.keep);
  check("drawn later: as kept, not as today's design would grow it", [savedLook("agent-a", null).colours.body, savedLook("agent-a", null).eyeFamily], ["#123456", "pie"]);
  check("…without asking the core to keep it again", c.asked.filter((id) => id === "agent-a").length, 1);

  // a look from before the core kept them, in a window's own storage: handed over, then dropped there
  const legacy = { ...lookOf("agent-b"), colours: { ...lookOf("agent-b").colours, body: "#654321" } };
  const p = page({ "hope.mascot.agent-b": JSON.stringify(legacy) });
  const handed = savedLook("agent-b", p.store);
  await settle();
  check("an old window's look: drawn, kept by the core, dropped from the window", [handed.colours.body, JSON.parse(c.kept.get("agent-b")!).colours.body, p.m.has("hope.mascot.agent-b")], ["#654321", "#654321", false]);

  // two windows drawing a new agent at once: the core's first one is what both end with
  const other = { ...lookOf("agent-c"), colours: { ...lookOf("agent-c").colours, body: "#0A0B0C" } };
  c.kept.set("agent-c", JSON.stringify(other));
  savedLook("agent-c", null);
  await settle();
  check("another window kept it first: its look is the one drawn from then on", savedLook("agent-c", null).colours.body, "#0A0B0C");

  savedLook("gone-1", null);
  await settle();
  check("not kept (no such chat or bot): still a mascot, grown from its id", savedLook("gone-1", null).body.d, lookOf("gone-1").body.d);
  forgetKept();
  keptLooks({ "agent-d": { ...lookOf("agent-d"), seed: "someone-else" }, "agent-e": "{not a look" }, c.keep);
  check("a kept record that isn't this agent's look: grown afresh", [savedLook("agent-d", null).seed, savedLook("agent-e", null).seed], ["agent-d", "agent-e"]);
  // Kept looks this Hope can't fully draw: a part it doesn't know (taken out of the code, or added by
  // a newer Hope), or a record it can't read (a newer format). Drawn as best it can, never saved: the
  // kept one must still be there for the Hope that can draw it.
  const newer = { ...lookOf("agent-h"), eyeFamily: "laser", colours: { ...lookOf("agent-h").colours, body: "#ABCDEF" } };
  const newerFormat = { ...lookOf("agent-i"), v: 2, body: { ...lookOf("agent-i").body, d: "M0 0Z", extra: [1] } };
  c.kept.set("agent-h", JSON.stringify(newer));
  c.kept.set("agent-i", JSON.stringify(newerFormat));
  const before = new Map(c.kept);
  forgetKept();
  keptLooks(c.all(), c.keep);
  c.asked.length = 0;
  const h = savedLook("agent-h", null);
  const i = savedLook("agent-i", null);
  await settle();
  check(
    "a kept look with an eye style this Hope doesn't know: drawn with its own shape and colour, a known eye in its place",
    [h.colours.body, h.body.d === lookOf("agent-h").body.d, h.eyeFamily],
    ["#ABCDEF", true, lookOf("agent-h").eyeFamily],
  );
  check("a kept look in a format this Hope can't read: drawn from its id", i.body.d === lookOf("agent-i").body.d, true);
  check(
    "…and neither is saved over: a newer Hope opened again finds them as it kept them",
    [c.kept.get("agent-h") === before.get("agent-h"), c.kept.get("agent-i") === before.get("agent-i"), c.asked],
    [true, true, []],
  );
  forgetKept();
  check("no core at all (before it's asked): grown from the id", savedLook("agent-f", null).body.d, lookOf("agent-f").body.d);
  const refusing = { getItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
  check("a window's storage refused: the same", savedLook("agent-g", refusing).seed, "agent-g");
}

// ---- a live face: what it can move, and how ----------------------------------------------------
every("every open-eyed face has two eyes that can glance, each clipped to its own white", SEEDS.slice(0, 200), (s) => {
  for (const st of STATES) {
    const svg = mascotSvg(s, st, { size: 48 });
    if (svg.includes("__ID__")) return `${s} ${st}: an unfilled clip id`;
    const gazes = svg.match(/class="hm-gaze"/g)?.length ?? 0;
    if (st !== "done" && gazes !== 2) return `${s} ${st}: ${gazes} gaze groups`;
    for (const [, id] of svg.matchAll(/clip-path="url\(#([^)]+)\)"/g)) if (!svg.includes(`id="${id}"`)) return `${s} ${st}: clip ${id} missing`;
  }
  return null;
});
check("two mascots on one page never share a clip", (() => {
  const ids = (svg: string) => [...svg.matchAll(/<clipPath id="([^"]+)"/g)].map((x) => x[1]);
  const a = ids(mascotSvg("one", "idle")), b = ids(mascotSvg("two", "idle"));
  return a.some((x) => b.includes(x));
})(), false);
every("glances stay in the eye and hold a human while", STATES.flatMap((st) => (["left", "right"] as const).map((edge) => ({ st, edge }))), ({ st, edge }) => {
  const r = rng(`gaze/${st}/${edge}`);
  for (let i = 0; i < 200; i++) {
    const g = gazeStep(st, edge, r, i);
    if (Math.abs(g.x) > 1 || Math.abs(g.y) > 1) return `${st} ${edge} step ${i}: ${g.x}, ${g.y}`;
    if (g.hold < 300 || g.hold > 4500) return `${st} ${edge} step ${i}: holds ${g.hold} ms`;
  }
  return null;
});
check("needs you: it looks out at the screen, away from its edge", [gazeStep("needs-you", "right", rng("x"), 0).x < 0, gazeStep("needs-you", "left", rng("x"), 0).x > 0], [true, true]);
check("working: it reads along, left to right", [0, 1, 2].map((i) => gazeStep("working", "right", rng("x"), i).x).every((x, i, xs) => i === 0 || x > xs[i - 1]), true);
check("didn't finish: it mostly looks down", [0, 1, 2].every((i) => gazeStep("failed", "right", rng("x"), i).y > 0.5), true);
every("blinks: every 1.8 to 6.2 s", STATES.map((st) => st), (st) => {
  const r = rng(`blink/${st}`);
  for (let i = 0; i < 200; i++) {
    const b = blinkStep(st, r);
    if (b.wait < 1800 || b.wait > 6200) return `${st}: ${b.wait}`;
  }
  return null;
});

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
