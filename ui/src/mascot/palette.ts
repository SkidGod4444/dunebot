// A mascot's colours, chosen in OKLCH: one of fourteen vivid hue families (cream among them), nudged
// by the seed, brought into sRGB, and lifted until the black ink on it keeps strong contrast.
import { rng } from "./rng";

/** The ink: outlines, pupils, mouths. */
export const INK = "#1B1A1F";
/** Eye whites. */
export const WHITE = "#FFFFFF";
/** Ink drawn straight on the body (a mouth, solid eyes) keeps at least this WCAG contrast. */
export const MIN_INK_CONTRAST = 4.5;

export type Oklch = { l: number; c: number; h: number };

// The families: [name, lightness, chroma, hue]. Vivid, but light enough for black ink.
export const HUES = [
  ["red", 0.66, 0.21, 27],
  ["orange", 0.74, 0.18, 52],
  ["yellow", 0.88, 0.17, 96],
  ["lime", 0.87, 0.2, 128],
  ["green", 0.76, 0.2, 148],
  ["mint", 0.87, 0.11, 172],
  ["sky", 0.78, 0.13, 232],
  ["blue", 0.66, 0.18, 260],
  ["periwinkle", 0.79, 0.09, 276],
  ["violet", 0.66, 0.22, 306],
  ["lilac", 0.84, 0.09, 318],
  ["hot pink", 0.68, 0.23, 356],
  ["pink", 0.86, 0.075, 352],
  ["cream", 0.93, 0.045, 88],
] as const;

// ---- OKLCH → sRGB ----------------------------------------------------------------------------
function linear({ l, c, h }: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}
const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
const encode = (v: number) => {
  const x = Math.min(1, Math.max(0, v));
  return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
};

/** The colour as #RRGGBB, its chroma lowered until it fits sRGB. */
export function hex(col: Oklch): string {
  let { c } = col;
  if (!inGamut(linear(col))) {
    let lo = 0, hi = c;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(linear({ ...col, c: mid }))) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  return "#" + linear({ ...col, c }).map((v) => Math.round(encode(v) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

// ---- contrast (WCAG 2) -----------------------------------------------------------------------
function luminance(h: string) {
  const ch = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// ---- a seed's colours ------------------------------------------------------------------------
export type Colours = {
  hue: (typeof HUES)[number][0];
  base: Oklch;
  /** The body. */
  body: string;
  /** Lighter, for the top of the body. */
  light: string;
  /** Darker and a little warmer, for the body's lower edge. */
  shade: string;
  /** The heavy upper eyelid: a darker body tone. */
  lid: string;
  /** A list avatar's tile: light at the top, the body's hue lower down. */
  tileTop: string;
  tileBottom: string;
};

// Yellows and limes go olive when darkened in place: their shade leans toward orange instead.
const shadeHue = (h: number) => (h > 70 && h < 140 ? h - 18 : h);

export function coloursOf(seed: string): Colours {
  const r = rng(`${seed}/colour`);
  const [name, l0, c0, h0] = HUES[r.int(HUES.length)];
  const h = (h0 + r.int(13) - 6 + 360) % 360;
  let base: Oklch = { l: l0 + (r.int(7) - 3) / 100, c: c0 * (0.9 + r.int(13) / 100), h };
  let body = hex(base);
  while (contrast(body, INK) < MIN_INK_CONTRAST && base.l < 0.97) {
    base = { ...base, l: Math.round((base.l + 0.01) * 100) / 100 };
    body = hex(base);
  }
  const { l, c } = base;
  return {
    hue: name,
    base,
    body,
    light: hex({ l: Math.min(0.97, l + 0.07), c: c * 0.92, h }),
    shade: hex({ l: l - 0.2, c: Math.min(0.24, c * 1.08 + 0.02), h: shadeHue(h) }),
    lid: hex({ l: l - 0.14, c: Math.min(0.22, c * 1.04 + 0.015), h: shadeHue(h) }),
    tileTop: hex({ l: 0.975, c: 0.012, h }),
    tileBottom: hex({ l: Math.max(0.82, Math.min(0.92, l + 0.04)), c: Math.min(0.08, c * 0.45), h }),
  };
}
