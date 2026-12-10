// A mascot for every agent, grown from a seed (its id): a puffy body of its own shape and colour, a
// retro face that changes with the agent's state. The same seed always gives the same mascot, so an
// agent stays recognisable; a reroll is a new seed (`${id}:${n}`).
//
// A mascot can also be drawn from its Look: the record of everything the seed chose (its outline,
// colours, eyes, mouths). Hope saves an agent's Look the first time it's drawn (saved.ts), so a later
// change to the designs here reaches new agents only, never a face someone already knows.
//
// Pure: strings in, an SVG string out. No DOM, no dependencies. Motion is mascot.css's job; it finds
// the parts by class (hm-body, hm-eyes, hm-mouth, hm-sprout, hm-bud) and the state on data-state.
import { hash, rng } from "./rng";
import { bodyOf, type Body, type ShapeFamily } from "./shape";
import { coloursOf, type Colours } from "./palette";
import { drawEyes, EYE_FAMILIES, EYES_DRAWN, FACE_BOX, MOUTHS, MOUTHS_FOR, r2, STATES, type AgentState, type EyeFamily, type EyeMeta, type Part } from "./parts";

export type { AgentState, EyeFamily, ShapeFamily };
export { STATES };

export type Traits = {
  shape: ShapeFamily;
  /** The body's colour. */
  colour: string;
  /** A list avatar's tile colour, in the body's hue. */
  tile: string;
  eyeFamily: EyeFamily;
  feet: boolean;
};

export type MascotOptions = {
  /** Pixels across (it is square). 24 and below draws the small variant: no teeth lines or pie cuts, thicker ink. */
  size?: number;
  /** The main agent: a small sprout with a glowing bud on top, so it is easy to find. */
  main?: boolean;
  /** On a rounded-square tile, the character big and running off its sides and bottom: for lists and icons. */
  tile?: boolean;
  /** Read out by screen readers. */
  title?: string;
};

function eyeFamilyOf(seed: string): EyeFamily {
  const r = rng(`${seed}/eyes`);
  let k = r.int(EYE_FAMILIES.reduce((s, [, w]) => s + w, 0));
  for (const [f, w] of EYE_FAMILIES) {
    if (k < w) return f;
    k -= w;
  }
  return "lidded";
}

export function traitsOf(seed: string): Traits {
  const body = bodyOf(seed);
  const c = coloursOf(seed);
  return { shape: body.family, colour: c.body, tile: c.tileBottom, eyeFamily: eyeFamilyOf(seed), feet: body.feet };
}

/** Which mouth this agent makes in this state. */
export function mouthOf(seed: string, state: AgentState): string {
  return rng(`${seed}/mouth/${state}`).pick(MOUTHS_FOR[state]);
}

/** Everything a seed chose, to save and draw from later (JSON-safe). */
export type Look = {
  v: 1;
  seed: string;
  body: Pick<Body, "family" | "d" | "face" | "box" | "crown" | "feet">;
  colours: Colours;
  eyeFamily: EyeFamily;
  /** Where its eyes rest when idle (-1…1 each way). */
  gaze: { x: number; y: number };
  mouths: Record<AgentState, string>;
  /** Its blink's offset (s), so a crew never blinks in step. */
  blink: number;
};

export function lookOf(seed: string): Look {
  const { family, d, face, box, crown, feet } = bodyOf(seed);
  const r = rng(`${seed}/look`);
  return {
    v: 1,
    seed,
    body: { family, d, face, box, crown, feet },
    colours: coloursOf(seed),
    eyeFamily: eyeFamilyOf(seed),
    gaze: { x: (r.int(7) - 3) / 10, y: (r.int(5) - 2) / 10 },
    mouths: Object.fromEntries(STATES.map((st) => [st, mouthOf(seed, st)])) as Record<AgentState, string>,
    blink: -((hash(`${seed}/blink`) % 5600) / 1000),
  };
}

// A saved Look goes into the page as markup: only exactly this shape passes.
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const nums = (o: unknown, keys: string[]) => !!o && typeof o === "object" && keys.every((k) => num((o as Record<string, unknown>)[k]));
const COLOUR = /^#[0-9A-Fa-f]{6}$/;
const OUTLINE = /^M[0-9.\- ,MCLQZ]{1,20000}Z$/;
/** Whether `v` is a Look this code can draw (a design since removed is not: it's drawn afresh). */
export function isLook(v: unknown, seed: string): v is Look {
  if (!v || typeof v !== "object") return false;
  const l = v as Look;
  const c = l.colours as unknown as Record<string, unknown>;
  return (
    l.v === 1 &&
    l.seed === seed &&
    !!l.body &&
    typeof l.body.d === "string" &&
    OUTLINE.test(l.body.d) &&
    nums(l.body.face, ["x", "y", "s"]) &&
    nums(l.body.crown, ["x", "y"]) &&
    Array.isArray(l.body.box) &&
    l.body.box.length === 4 &&
    l.body.box.every(num) &&
    typeof l.body.feet === "boolean" &&
    !!c &&
    typeof c.hue === "string" &&
    HUE_NAME.test(c.hue) &&
    ["body", "light", "shade", "lid", "tileTop", "tileBottom"].every((k) => typeof c[k] === "string" && COLOUR.test(c[k] as string)) &&
    EYES_DRAWN.includes(l.eyeFamily) &&
    nums(l.gaze, ["x", "y"]) &&
    !!l.mouths &&
    STATES.every((st) => drawable(l.mouths[st])) &&
    num(l.blink)
  );
}

// A kept look is checked against what can be drawn (EYES_DRAWN, MOUTHS), never against what a new
// mascot picks from today, so taking a part out of the mix leaves the faces wearing it as they are.
const HUE_NAME = /^[a-z][a-z -]{0,23}$/; // a name ("hot pink"), never drawn into the markup
const drawable = (m: unknown) => typeof m === "string" && Object.prototype.hasOwnProperty.call(MOUTHS, m);

/** A kept look this code can't draw all of: its shape, colours and every part it can draw stay, and
 * only a missing part is chosen from today's designs. Drawn, never saved (saved.ts): the part may be
 * one a newer Hope added, and the kept look must still be there when that Hope runs again. Anything
 * else wrong with it: null. */
export function repairLook(v: unknown, seed: string): Look | null {
  if (!v || typeof v !== "object") return null;
  const l = v as Look;
  const today = lookOf(seed);
  const had = (l.mouths && typeof l.mouths === "object" ? l.mouths : {}) as Record<string, unknown>;
  const fixed: Look = {
    v: l.v,
    seed: l.seed,
    body: l.body,
    colours: l.colours,
    eyeFamily: EYES_DRAWN.includes(l.eyeFamily) ? l.eyeFamily : today.eyeFamily,
    gaze: l.gaze,
    mouths: Object.fromEntries(STATES.map((st) => [st, drawable(had[st]) ? had[st] : today.mouths[st]])) as Look["mouths"],
    blink: l.blink,
  };
  return isLook(fixed, seed) ? fixed : null;
}

/** The face's parts, in face coordinates (for checks and the parts sheet). */
export function faceOf(seed: string | Look, state: AgentState, small = false): { eyes: Part & { meta: EyeMeta }; mouth: Part; mouthId: string; family: EyeFamily } {
  const l = typeof seed === "string" ? lookOf(seed) : seed;
  const mouthId = l.mouths[state];
  const eyes = drawEyes(l.eyeFamily, state, { small, lid: l.colours.lid, body: l.colours.body, look: l.gaze });
  return { eyes, mouth: MOUTHS[mouthId].draw(small), mouthId, family: l.eyeFamily };
}

// ---- the main agent's mark: a sprout with a glowing bud (from the crew set) ---------------------
const LEAF = "M0 0 C1.2 -2.4 5.1 -2.8 6.2 -0.8 C6.9 0.7 4.6 1.8 2.6 1.4 C1.3 1.2 0.4 0.7 0 0 Z";
const LIFT: Record<AgentState, number> = { idle: 30, working: 30, "needs-you": 50, done: 40, failed: -22 };
function sprout(x: number, y: number, state: AgentState, colours: Colours, id: string) {
  const green = colours.hue === "green" || colours.hue === "lime" || colours.hue === "mint" ? "#3E7B2A" : "#5DA33A";
  const top = y - (state === "needs-you" ? 4.4 : 3.8);
  const a = LIFT[state];
  return (
    `<g class="hm-sprout">` +
    `<path d="M${r2(x)} ${r2(y + 1.4)}L${r2(x)} ${r2(top)}" fill="none" stroke="${green}" stroke-width="1.5" stroke-linecap="round"/>` +
    `<path d="${LEAF}" transform="translate(${r2(x)} ${r2(top)}) rotate(${-a})" fill="${green}"/>` +
    `<path d="${LEAF}" transform="translate(${r2(x)} ${r2(top)}) scale(-1 1) rotate(${-a})" fill="${green}"/>` +
    `<g class="hm-bud">` +
    `<circle cx="${r2(x)}" cy="${r2(top - 1.2)}" r="4.4" fill="url(#${id}-glow)"/>` +
    `<circle cx="${r2(x)}" cy="${r2(top - 1.2)}" r="1.8" fill="#FFE27A"/>` +
    `<circle cx="${r2(x - 0.55)}" cy="${r2(top - 1.75)}" r="0.6" fill="#FFFFFF" opacity="0.9"/>` +
    `</g></g>`
  );
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Where the character goes on a tile, as in an app icon: big, running off the bottom and (unless
 * it is narrow) both sides, its top and the main agent's sprout still showing against the light. */
export function onTile(body: Pick<Body, "face" | "box">, main: boolean) {
  const { face, box } = body;
  const half = Math.max(-FACE_BOX.x0, FACE_BOX.x1) * face.s, below = FACE_BOX.y1 * face.s;
  const headroom = main ? 12 : 7;
  const sides = Math.max(26 / (face.x - box[0]), 26 / (box[2] - face.x)); // passes both sides by 2
  const top = (45 - headroom) / (below + face.y - box[1]); // the top shows, with the face at its lowest
  const k = Math.max(main ? 0.95 : 1.15, Math.min(sides, top, 20 / half));
  const lowest = 45 - k * below; // the face's bottom stays on the tile
  let fy = Math.max(27, headroom + k * (face.y - box[1]));
  fy = Math.max(fy, 50 - k * (box[3] - face.y)); // the bottom runs off
  fy = Math.min(fy, lowest);
  return { k, tx: 24 - k * face.x, ty: fy - k * face.y };
}

/** A mascot, from its seed or its saved Look. */
export function mascotSvg(from: string | Look, state: AgentState, opts: MascotOptions = {}): string {
  const look = typeof from === "string" ? lookOf(from) : from;
  const seed = look.seed;
  const size = opts.size ?? 48;
  const main = !!opts.main, tile = !!opts.tile;
  const body = look.body;
  const c = look.colours;
  const id = `hm${hash(`${seed}|${state}|${size}|${main}|${tile}`).toString(36)}`;
  const place = tile ? onTile(body, main) : null;
  const small = size * (place ? place.k : 1) <= 26;
  const { eyes, mouth } = faceOf(look, state, small);
  const { face, box } = body;
  const bottom = box[3];

  // static poses: the main agent a little smaller under its sprout; a slump when something failed
  const poses: string[] = [];
  if (main && !tile) poses.push(`translate(${r2(24 * 0.16)} ${r2(bottom * 0.16)}) scale(0.84)`);
  if (state === "failed") poses.push(`translate(0 ${r2(bottom * 0.035)}) scale(1 0.965)`);

  const blink = look.blink;
  const defs =
    `<defs>` +
    `<path id="${id}-b" d="${body.d}"/>` +
    `<clipPath id="${id}-c"><use href="#${id}-b"/></clipPath>` +
    `<radialGradient id="${id}-g" cx="0.42" cy="0.2" r="0.9"><stop offset="0" stop-color="${c.light}"/><stop offset="0.62" stop-color="${c.body}"/></radialGradient>` +
    `<filter id="${id}-s" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.4"/></filter>` +
    `<filter id="${id}-h" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6"/></filter>` +
    // light where the body, moved down and right, no longer covers it (its top); shade where, moved up, it doesn't (its bottom)
    `<mask id="${id}-ml" maskUnits="userSpaceOnUse" x="-12" y="-12" width="72" height="72"><rect x="-12" y="-12" width="72" height="72" fill="#FFFFFF"/><use href="#${id}-b" fill="#000000" transform="translate(0.9 2.6)" filter="url(#${id}-h)"/></mask>` +
    `<mask id="${id}-ms" maskUnits="userSpaceOnUse" x="-12" y="-12" width="72" height="72"><rect x="-12" y="-12" width="72" height="72" fill="#FFFFFF"/><use href="#${id}-b" fill="#000000" transform="translate(-1.1 -3.4)" filter="url(#${id}-s)"/></mask>` +
    (main ? `<radialGradient id="${id}-glow"><stop offset="0" stop-color="#FFE27A" stop-opacity="0.85"/><stop offset="1" stop-color="#FFE27A" stop-opacity="0"/></radialGradient>` : "") +
    (tile
      ? `<clipPath id="${id}-t"><rect width="48" height="48" rx="11"/></clipPath>` +
        `<linearGradient id="${id}-tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0.1" stop-color="${c.tileTop}"/><stop offset="1" stop-color="${c.tileBottom}"/></linearGradient>`
      : "") +
    `</defs>`;

  const character =
    `<g class="hm-pose"${poses.length ? ` transform="${poses.join(" ")}"` : ""}>` +
    `<g class="hm-body">` +
    `<use href="#${id}-b" fill="url(#${id}-g)"/>` +
    `<g clip-path="url(#${id}-c)">` +
    // the lower edge rolls away into shade; the top catches the light
    `<rect x="-12" y="-12" width="72" height="72" fill="${c.shade}" fill-opacity="0.62" mask="url(#${id}-ms)"/>` +
    `<rect x="-12" y="-12" width="72" height="72" fill="#FFFFFF" fill-opacity="0.4" mask="url(#${id}-ml)"/>` +
    `</g>` +
    `<g class="hm-face" transform="translate(${r2(face.x)} ${r2(face.y)}) scale(${face.s})">` +
    `<g class="hm-eyes">${eyes.svg.replaceAll("__ID__", id)}</g>` +
    `<g class="hm-mouth">${mouth.svg}</g>` +
    `</g>` +
    (main ? sprout(body.crown.x, body.crown.y, state, c, id) : "") +
    `</g></g>`;

  const label = esc(opts.title ?? "An agent");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="${size}" height="${size}" class="hm-mascot" data-state="${state}"` +
    `${tile ? ' data-tile=""' : ""}${main ? ' data-main=""' : ""} role="img" aria-label="${label}"` +
    ` style="--hm-oy:${r2(bottom)}px;--hm-blink:${r2(blink)}s">` +
    defs +
    (place
      ? `<g clip-path="url(#${id}-t)"><rect width="48" height="48" fill="url(#${id}-tg)"/>` +
        `<g transform="translate(${r2(place.tx)} ${r2(place.ty)}) scale(${r2(place.k)})">${character}</g></g>`
      : character) +
    `</svg>`
  );
}
