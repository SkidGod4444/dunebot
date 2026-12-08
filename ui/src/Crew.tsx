import { useEffect, useMemo, useRef, useState } from "react";
import "./crew.css";
import { crewOf, hueOf, type Member } from "./crew-list";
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
const bridge = (window.dunebot as unknown as { crew?: Bridge }).crew;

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
        {shown.map((m) => (
          <div key={m.id} className="dm-crew-slot" role="listitem" data-rest={resting(m) || undefined}>
            <button
              className="dm-crew-mate"
              data-state={m.state}
              aria-label={`${m.title}${m.main ? " (main agent)" : ""}: ${SAID[m.state]}`}
              onPointerEnter={() => enter(m.id)}
              onPointerLeave={leave}
              onClick={() => bridge?.open(m.id)}
            >
              <Mate m={m} />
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

/** One character: a little sand-coloured sprite in the agent's own colour, its face saying what
 * it's doing. The main agent has an antenna with a light on it. */
function Mate({ m }: { m: Member }) {
  const h = hueOf(m.id);
  const fill = `hsl(${h} 62% 68%)`;
  const line = `hsl(${h} 45% 26%)`;
  const ink = "#1c1c1e";
  const eyes =
    m.state === "done" ? (
      <g fill="none" stroke={ink} strokeWidth={2} strokeLinecap="round">
        <path d="M16.5 25 Q19.5 21.5 22.5 25" />
        <path d="M25.5 25 Q28.5 21.5 31.5 25" />
      </g>
    ) : m.state === "failed" ? (
      <g stroke={ink} strokeWidth={2} strokeLinecap="round">
        <path d="M16.5 25.5 h6" />
        <path d="M25.5 25.5 h6" />
      </g>
    ) : (
      <g className="dm-crew-eyes">
        <ellipse cx={19.5} cy={24.5} rx={3.6} ry={4.2} fill="#fff" stroke={line} strokeWidth={1} />
        <ellipse cx={28.5} cy={24.5} rx={3.6} ry={4.2} fill="#fff" stroke={line} strokeWidth={1} />
        <g className="dm-crew-pupils" fill={ink}>
          <circle cx={m.state === "needs-you" ? 19.5 : 20} cy={m.state === "needs-you" ? 23.6 : 25.2} r={1.9} />
          <circle cx={m.state === "needs-you" ? 28.5 : 29} cy={m.state === "needs-you" ? 23.6 : 25.2} r={1.9} />
        </g>
      </g>
    );
  const mouth =
    m.state === "done" ? (
      <path d="M19.5 30.5 Q24 35.5 28.5 30.5" fill="none" stroke={ink} strokeWidth={2} strokeLinecap="round" />
    ) : m.state === "failed" ? (
      <path d="M20.5 33 Q24 30.5 27.5 33" fill="none" stroke={ink} strokeWidth={2} strokeLinecap="round" />
    ) : m.state === "needs-you" ? (
      <ellipse cx={24} cy={32} rx={2.4} ry={2.8} fill={ink} />
    ) : m.state === "working" ? (
      <circle cx={24} cy={32} r={1.4} fill={ink} />
    ) : (
      <path d="M21 31 Q24 33.5 27 31" fill="none" stroke={ink} strokeWidth={1.8} strokeLinecap="round" />
    );
  return (
    <svg viewBox="0 0 48 48" aria-hidden>
      <ellipse cx={24} cy={45} rx={12} ry={2.2} fill="rgba(0,0,0,.22)" />
      <g className="dm-crew-body">
        {m.main && (
          <g>
            <path d="M24 11 V5" stroke={line} strokeWidth={2} strokeLinecap="round" />
            <circle className="dm-crew-antenna" cx={24} cy={4} r={2.6} fill="#ffd34d" stroke={line} strokeWidth={1} />
          </g>
        )}
        <path
          d="M9.5 37.5 C9.5 21 14 10.5 24 10.5 C34 10.5 38.5 21 38.5 37.5 C38.5 41.5 35.5 42.5 32.5 41.2 C29.8 40 27.4 42.6 24 42.6 C20.6 42.6 18.2 40 15.5 41.2 C12.5 42.5 9.5 41.5 9.5 37.5 Z"
          fill={fill}
          stroke={line}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        <ellipse cx={17} cy={17.5} rx={3.2} ry={2} fill="#fff" opacity={0.4} transform="rotate(-30 17 17.5)" />
        {eyes}
        {mouth}
        {m.state === "failed" && <path d="M34 18 q1.6 2.6 0 3.6 q-1.6 -1 0 -3.6 Z" fill="#8fd3ff" stroke={line} strokeWidth={0.8} />}
      </g>
      {m.state === "working" && (
        // Above the main agent's antenna, or where it would be.
        <g fill={ink} transform={m.main ? "translate(0 -6)" : undefined}>
          <circle className="dm-crew-dot" cx={18} cy={4.5} r={1.6} />
          <circle className="dm-crew-dot" cx={24} cy={4.5} r={1.6} />
          <circle className="dm-crew-dot" cx={30} cy={4.5} r={1.6} />
        </g>
      )}
    </svg>
  );
}
