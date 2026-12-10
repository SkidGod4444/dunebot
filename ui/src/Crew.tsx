import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import "./crew.css";
import { crewOf, type Member } from "./crew-list";
import { mascotSvg } from "./mascot/mascot";
import { liveFace, type LiveFace } from "./mascot/live";
import { savedLook } from "./mascot/saved";
import "./mascot/mascot.css";
import { STATE_TEXT, useStore, type AgentState } from "./store";

/**
 * The crew: your agents as little characters on the screen's edge (electron/crew.mjs makes the window
 * and keeps it out of pictures of the screen). The main agent is always there; the others while
 * they work, wait for you, or have news. A character shows only its name (on hover) and what it's
 * doing, never its answers (a name starts as the user's first words to it). Clicking one opens it in Agents.
 */
type Edge = "left" | "right";
type Bridge = {
  /** The pointer is on a character: the window takes clicks (else they go to what's under it). */
  mouse: (on: boolean) => void;
  /** How many characters, a "+N" or not, a name shown, and the first resting (the main agent, idle,
   * drawn small): the window's size, and where a character is (electron/crew-place.mjs). */
  size: (n: number, more: boolean, wide: boolean, rest: boolean) => void;
  /** Opens an agent in Agents (null: the list). */
  open: (id: string | null) => void;
  onEdge: (fn: (edge: Edge) => void) => () => void;
};
const bridge = (window.hope as unknown as { crew?: Bridge }).crew;

/** The main agent with nothing going on: small and faded at the edge, full size when pointed at. */
const resting = (m?: Member) => !!m?.main && m.state === "idle";

const SAID: Record<AgentState, string> = { ...STATE_TEXT, idle: "Ready" };

export function Crew() {
  const ready = useStore((s) => s.ready);
  const threads = useStore((s) => s.threads);
  const busy = useStore((s) => s.busy);
  const waiting = useStore((s) => s.waiting);
  const [edge, setEdge] = useState<Edge>("right");
  const [hover, setHover] = useState<string | null>(null);
  const { shown, more } = useMemo(() => crewOf(threads, busy, waiting), [threads, busy, waiting]);
  const named = shown.find((m) => m.id === hover) ?? null;

  useEffect(() => bridge?.onEdge(setEdge), []);
  const rest = resting(shown[0]); // (said again when the main agent goes idle or gets going)
  useEffect(() => {
    if (ready) bridge?.size(shown.length, more > 0, !!named, rest);
  }, [ready, shown.length, more > 0, !!named, rest]);
  // The one named left (its agent went idle, or was deleted): the window narrows again.
  useEffect(() => {
    if (hover && !named) leave();
  }, [hover, named]);
  useEffect(() => () => window.clearTimeout(going.current), []);

  // The name goes a moment after the pointer: the window widening under a still pointer can send a
  // leave and an enter at once, and narrowing at once would flicker between the two.
  const going = useRef(0);
  function enter(id: string) {
    window.clearTimeout(going.current);
    setHover(id);
    bridge?.mouse(true);
  }
  function leave() {
    bridge?.mouse(false);
    window.clearTimeout(going.current);
    going.current = window.setTimeout(() => setHover(null), 150);
  }

  return (
    <div className="dm-crew" data-edge={edge} role="list" aria-label="Your agents">
      <div className="dm-crew-col">
        {shown.map((m, i) => (
          <div key={m.id} className="dm-crew-slot" role="listitem" data-rest={resting(m) || undefined}>
            <button
              className="dm-crew-mate"
              data-state={m.state}
              aria-label={`${m.title}${m.main ? " (main agent)" : ""}: ${SAID[m.state]}`}
              onPointerEnter={() => enter(m.id)}
              onPointerLeave={leave}
              onClick={() => bridge?.open(m.id)}
            >
              <Mate m={m} edge={edge} glanceAt={glanceAt(shown, hover, i)} />
              {m.state === "needs-you" && <span className="dm-crew-ring" />}
            </button>
            {(m.state === "needs-you" || m.state === "done" || m.state === "failed") && (
              <span className="dm-crew-badge" data-state={m.state} aria-hidden>
                {m.state === "done" ? "✓" : "!"}
              </span>
            )}
            {named?.id === m.id && (
              <div className="dm-crew-name">
                <b>
                  {m.title}
                  {m.main && <i>Main</i>}
                </b>
                <span>{SAID[m.state]}</span>
              </div>
            )}
          </div>
        ))}
        {more > 0 && (
          <button
            className="dm-crew-more"
            aria-label={`${more} more in Agents`}
            onPointerEnter={() => bridge?.mouse(true)}
            onPointerLeave={() => bridge?.mouse(false)}
            onClick={() => bridge?.open(null)}
          >
            +{more}
          </button>
        )}
      </div>
    </div>
  );
}

/** Where a character glances while the pointer is on a crewmate: up (-1) or down (1) at it. */
function glanceAt(shown: Member[], hover: string | null, i: number): number | null {
  const h = shown.findIndex((m) => m.id === hover);
  return h < 0 || h === i ? null : h < i ? -1 : 1;
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const SHUT = [{ transform: "scaleY(1)" }, { transform: "scaleY(0.08)" }];

/** One character: the agent's own mascot (ui/src/mascot, its look kept from the first time it was
 * drawn), with a live face (live.ts): glancing about as its state suggests, blinking, looking at the
 * pointer or at the crewmate under it. A new state blinks through: the old face shuts its eyes, the
 * new one opens them. The main agent wears a sprout with a glowing bud. */
function Mate({ m, edge, glanceAt }: { m: Member; edge: Edge; glanceAt: number | null }) {
  const look = useMemo(() => savedLook(m.id), [m.id]);
  const [state, setState] = useState(m.state);
  const art = useRef<HTMLSpanElement>(null);
  const face = useRef<LiveFace | null>(null);
  const svg = useMemo(() => mascotSvg(look, state, { size: 48, main: m.main }), [look, state, m.main]);

  useEffect(() => {
    if (m.state === state) return;
    const eyes = art.current?.querySelector<SVGGElement>(".hm-eyes");
    if (!eyes || reduced()) return setState(m.state);
    const shut = eyes.animate(SHUT, { duration: 90, easing: "ease-in", fill: "forwards" });
    shut.onfinish = () => setState(m.state);
    return () => shut.cancel();
  }, [m.state, state]);

  useLayoutEffect(() => {
    const el = art.current?.querySelector<SVGSVGElement>("svg");
    if (!el) return;
    face.current = liveFace(el, state, edge, m.id);
    if (!reduced()) el.querySelector<SVGGElement>(".hm-eyes")?.animate([...SHUT].reverse(), { duration: 140, easing: "ease-out" });
    return () => face.current?.stop();
  }, [svg, edge]);

  useEffect(() => face.current?.look(glanceAt == null ? null : { x: 0, y: glanceAt * 0.9 }), [glanceAt, svg]);

  function follow(e: PointerEvent<HTMLSpanElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    face.current?.look({ x: (e.clientX - b.left) / (b.width / 2) - 1, y: (e.clientY - b.top) / (b.height / 2) - 1 });
  }
  return (
    <span
      ref={art}
      className="dm-crew-art"
      aria-hidden
      onPointerMove={follow}
      onPointerLeave={() => face.current?.look(null)}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
