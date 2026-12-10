// Seeds for mascots: a string's hash, and a small seeded random stream from it. The same seed always
// gives the same numbers, on every machine and every start.

/** A string's 32-bit hash: FNV-1a, then mixed so seeds that differ in one letter land far apart. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  return (h ^ (h >>> 12)) >>> 0;
}

export type Rng = {
  /** 0 (included) to 1 (not). */
  next(): number;
  /** a to b. */
  range(a: number, b: number): number;
  /** 0 to n - 1. */
  int(n: number): number;
  pick<T>(xs: readonly T[]): T;
  chance(p: number): boolean;
};

/** A seeded stream (mulberry32). Give each trait its own stream (`${seed}/shape`), so adding a
 * trait later doesn't change the others. */
export function rng(seed: string): Rng {
  let a = hash(seed);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (k) => Math.floor(next() * k),
    pick: (xs) => xs[Math.floor(next() * xs.length)],
    chance: (p) => next() < p,
  };
}
