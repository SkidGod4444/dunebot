// A mascot's face, alive on screen (the crew on the screen's edge): its eyes glance about as the
// state suggests (idle: wandering; working: reading along; needs you: looking out at the screen, then
// at you; done: up and content; didn't finish: down), it blinks at its own unsteady pace, a working
// mouth mumbles, and it looks at the pointer over it, or at a crewmate the pointer is over.
//
// The plan of glances is pure (gazeStep, for checks); liveFace runs it on a mascot's SVG with timers
// and the Web Animations API. It moves the parts mascot.ts marks: .hm-gaze (with how far each may
// travel, data-tx/ty), .hm-eyes and .hm-mouth. With reduced motion asked for, it does nothing.
import { rng, type Rng } from "./rng";
import type { AgentState } from "./parts";

export type Gaze = { x: number; y: number; hold: number };
export type Edge = "left" | "right";

/** The next glance (x, y in -1…1, where -1 is left/up) and how long it holds (ms). */
export function gazeStep(state: AgentState, edge: Edge, r: Rng, step: number): Gaze {
  const inward = edge === "right" ? -1 : 1; // toward the screen, away from its edge
  const ms = (a: number, b: number) => Math.round(a + r.next() * (b - a));
  switch (state) {
    case "working": {
      // reading along a line, then back to its start
      const at = step % 4;
      return at === 3 ? { x: -0.75, y: 0.55, hold: ms(650, 900) } : { x: -0.75 + at * 0.55, y: 0.55, hold: ms(340, 620) };
    }
    case "needs-you":
      // out at the screen, then at you, and again
      return step % 2 === 0 ? { x: inward * 0.9, y: 0, hold: ms(900, 1500) } : { x: 0, y: -0.15, hold: ms(1100, 1700) };
    case "done":
      return { x: (r.next() - 0.5) * 0.5, y: -0.35, hold: ms(2200, 4200) };
    case "failed":
      return step % 4 === 3 ? { x: inward * 0.3, y: -0.2, hold: ms(700, 1100) } : { x: (r.next() - 0.5) * 0.8, y: 0.8, hold: ms(1800, 3400) };
    default: {
      // wandering, coming back to the middle now and then
      if (r.next() < 0.35) return { x: 0, y: 0, hold: ms(1600, 3600) };
      return { x: (r.next() * 2 - 1) * 0.85, y: (r.next() * 2 - 1) * 0.5, hold: ms(1400, 4200) };
    }
  }
}

/** The wait before the next blink (ms), and whether it's a double one. */
export function blinkStep(state: AgentState, r: Rng): { wait: number; double: boolean } {
  const [a, b] = state === "working" ? [1800, 4200] : state === "done" ? [2600, 6000] : [2200, 6200];
  return { wait: Math.round(a + r.next() * (b - a)), double: r.next() < 0.18 };
}

export type LiveFace = {
  /** Look at a point (x, y in -1…1 around the face), or go back to its own glances (null). */
  look(at: { x: number; y: number } | null): void;
  stop(): void;
};

const still = (): LiveFace => ({ look() {}, stop() {} });

export function liveFace(svg: SVGSVGElement, state: AgentState, edge: Edge, seed: string): LiveFace {
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return still();
  const gazes = [...svg.querySelectorAll<SVGGElement>(".hm-gaze")];
  const eyes = svg.querySelector<SVGGElement>(".hm-eyes");
  const mouth = svg.querySelector<SVGGElement>(".hm-mouth");
  svg.setAttribute("data-live", ""); // mascot.css leaves the blinking to this
  const r = rng(`${seed}/live/${state}/${Date.now()}`);
  const timers = new Set<number>();
  const later = (ms: number, fn: () => void) => {
    const t = window.setTimeout(() => (timers.delete(t), fn()), ms);
    timers.add(t);
  };
  let held: { x: number; y: number } | null = null;
  let step = 0;

  const aim = (x: number, y: number, ms: number) => {
    for (const g of gazes) {
      const tx = Number(g.dataset.tx) || 0, ty = Number(g.dataset.ty) || 0;
      g.style.transition = `transform ${ms}ms cubic-bezier(0.3, 0.7, 0.4, 1)`;
      g.style.transform = `translate(${(x * tx).toFixed(2)}px, ${(y * ty).toFixed(2)}px)`;
    }
  };
  const glance = () => {
    const g = gazeStep(state, edge, r, step++);
    if (!held) aim(g.x, g.y, 120);
    later(g.hold, glance);
  };
  const blink = () => {
    const b = blinkStep(state, r);
    later(b.wait, () => {
      if (state !== "done") {
        const shut = [{ transform: "scaleY(1)" }, { transform: "scaleY(0.08)", offset: 0.45 }, { transform: "scaleY(1)" }];
        eyes?.animate(shut, { duration: 150, easing: "ease-in-out", iterations: b.double ? 2 : 1 });
      }
      blink();
    });
  };
  const mumble = () => {
    later(Math.round(650 + r.next() * 900), () => {
      const sx = 1 + (r.next() - 0.5) * 0.25, sy = 0.65 + r.next() * 0.5;
      mouth?.animate([{ transform: "scale(1, 1)" }, { transform: `scale(${sx.toFixed(2)}, ${sy.toFixed(2)})` }, { transform: "scale(1, 1)" }], {
        duration: 260,
        easing: "ease-in-out",
      });
      mumble();
    });
  };

  glance();
  blink();
  if (state === "working") mumble();
  return {
    look(at) {
      held = at;
      if (at) aim(Math.max(-1, Math.min(1, at.x)), Math.max(-1, Math.min(1, at.y)), 90);
    },
    stop() {
      for (const t of timers) window.clearTimeout(t);
      timers.clear();
    },
  };
}
