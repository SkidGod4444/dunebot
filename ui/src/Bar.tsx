import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Maximize2, Mic, RotateCcw, Square } from "lucide-react";
import { AGENT_LOOK, agentName, call, errorText, get, keysLabel, openMain, openThread, pickMainEngine, sendFromBar, set, startFresh, toast as showToast, useStore, type Agent } from "./store";
import { Mascot, Typing } from "./parts";
import { botLook, useBots } from "./bots";
import { afterTurn, cardDone, hold, READ_WAIT_MS, readWaitOver, type Held, type Step } from "./held";
import { Level } from "./ui";

const mac = window.hope.platform === "darwin";

/** Hope's own logo at the bar's start; it pulses while the chat works. */
function Logo({ busy }: { busy?: boolean }) {
  return (
    <span className={`block overflow-hidden rounded-[6px] ${busy ? "animate-pulse" : ""}`}>
      <Mascot size={22} />
    </span>
  );
}


/** Sent: the bar closes and the answer shows beside the pointer (Caption.tsx). Refused: the bar
 * stays open with the reason under it, and what you asked goes back in the box. */
async function ask(text: string, putBack: (t: string) => void) {
  const id = await sendFromBar(text);
  if (id) window.hope.bar.sent(id);
  else {
    putBack(text);
    window.hope.bar.open();
  }
}

/**
 * The bar is only where you ask: type (tap ⌥⌘) or talk (hold ⌥⌘, or the mic button). There's no
 * conversation in it; the answer appears beside the pointer and is read aloud, and the whole
 * conversation is the main agent's, in Agents.
 */
export function Bar() {
  const ready = useStore((s) => s.ready);
  const coreDown = useStore((s) => s.coreDown);
  const material = useStore((s) => s.material);
  const voice = useStore((s) => s.voice);
  const activeId = useStore((s) => s.activeId);
  const thread = useStore((s) => s.threads.find((t) => t.id === s.activeId));
  const busy = useStore((s) => (s.activeId ? s.busy[s.activeId] : false));
  // What's asked here goes to the main agent; the engine picker and Start fresh are its too, even
  // while the bar shows another agent's card (bar:thread).
  const main = useStore((s) => s.threads.find((t) => t.main));
  const mainBusy = useStore((s) => s.threads.some((t) => t.main && (s.busy[t.id] || (s.waiting[t.id] ?? 0) > 0)));
  const prefAgent = useStore((s) => s.prefs.agent) ?? "claude";
  const toast = useStore((s) => s.toast);
  const [text, setText] = useState("");
  const [agents, setAgents] = useState<Agent[]>([]);
  const bots = useBots();
  const input = useRef<HTMLTextAreaElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const holding = useRef(false);
  const byKey = useRef(false); // the hold started from Space/Enter on the mic button
  const held = useRef<Held>(null);
  const readWait = useRef(0);
  // Words for the box (added to whatever is typed there), with the bar open on them.
  const putInBox = (said: string) => {
    setText((t) => (t.trim() ? `${t.trim()} ${said}` : said));
    window.hope.bar.open();
    input.current?.focus();
  };

  const glassy = material !== "none";
  const agent = main?.agent ?? prefAgent;
  const listening = voice.state === "listening";
  const transcribing = voice.state === "transcribing";

  // Just the input row: a capsule, like Spotlight. With a note under it: a card.
  // Refused by the Hope account (a plan, credits, sign-in): why, and the way to the account page.
  const refusal = useStore((s) => s.refusal);
  const showFooter = !!refusal || !!toast || voice.state === "downloading" || (voice.state === "error" && !!voice.message);
  const [cardHeight, setCardHeight] = useState(60);
  // Capped at 30: a taller input stays a rounded rectangle instead of a growing pill.
  const radius = showFooter ? 24 : Math.min(30, Math.round(cardHeight / 2));

  // The window follows the content's height; the native glass follows the card's shape.
  useLayoutEffect(() => {
    const el = outer.current;
    const c = card.current;
    if (!el || !c) return;
    const ro = new ResizeObserver(() => {
      window.hope.bar.resize(el.getBoundingClientRect().height);
      setCardHeight(c.getBoundingClientRect().height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sentRadius = useRef(0);
  useEffect(() => {
    if (material === "glass" && sentRadius.current !== radius) {
      sentRadius.current = radius;
      window.hope.glassRadius(radius);
    }
  }, [radius, material]);

  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    focus();
    // What you ask from the bar goes to the main agent (the card shows only its latest answer); its
    // conversation goes on until "Start fresh". Back to it if another agent was opened here (a card
    // of that agent's) or it was deleted.
    const freshen = () => {
      const s = get();
      // (By the agent marked main: ★ in Agents may have made another one main since.)
      if (!s.threads.some((t) => t.id === s.activeId && t.main)) openMain().catch(() => {});
    };
    const offFocus = window.hope.bar.onFocus((opts) => {
      if (opts?.fresh !== false) freshen();
      focus();
    });
    const offThread = window.hope.bar.onThread((id) => {
      if (get().activeId !== id) openThread(id);
    });
    // What you said: sent as a message, never as an answer to a card, and never into a busy turn:
    // said while the answer is still coming, it's asked once that answer has ended and been read
    // aloud (held.ts).
    const apply = (r: Step) => {
      if (r.held === held.current) return;
      held.current = r.held;
      if (r.held?.ended && !readWait.current) {
        readWait.current = window.setTimeout(() => {
          readWait.current = 0;
          apply(readWaitOver(held.current, get().activeId));
        }, READ_WAIT_MS);
      }
      if (r.held) return;
      window.clearTimeout(readWait.current);
      readWait.current = 0;
      window.hope.bar.held(null);
      if (r.send) ask(r.send, putInBox);
      else if (r.box) {
        putInBox(r.box);
        showToast("That answer stopped. What you said is in the box; press ↩ to send it.");
      }
    };
    const offCardDone = window.hope.bar.onCardDone(() => apply(cardDone(held.current, get().activeId)));
    const offEvent = window.hope.onEvent((m) => {
      if (m.event === "voice.state" && m.state === "listening") freshen();
      // The main agent's answer was on the card beside the pointer: seen, so it isn't news on the edge.
      if (m.event === "turn.ended" && get().threads.some((t) => t.main && t.id === m.threadId)) call("threads.seen", { id: m.threadId }).catch(() => {});
      if (m.event === "turn.ended") return apply(afterTurn(held.current, String(m.threadId), String(m.status), get().activeId));
      if (m.event === "core.exit" && held.current) {
        const said = held.current.text;
        apply({ held: null, box: said });
        return;
      }
      if (m.event !== "voice.transcript") return;
      const said = String(m.text ?? "").trim();
      if (!said) {
        if (m.note) showToast(m.note);
        return;
      }
      const s = get();
      const id = s.activeId;
      const occupied = id && (s.busy[id] || (s.waiting[id] ?? 0) > 0);
      if (occupied) {
        held.current = hold(held.current, id, said);
        window.hope.bar.held(held.current);
        return;
      }
      if (input.current?.value.trim()) {
        putInBox(said);
        showToast("Added to what you typed.");
      } else {
        ask(said, setText);
      }
    });
    window.hope.bar.agents().then(setAgents).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (["listening", "transcribing"].includes(get().voice.state)) call("voice.cancel");
      else window.hope.bar.hide();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      offFocus();
      offThread();
      offEvent();
      offCardDone();
      window.clearTimeout(readWait.current);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  async function submit() {
    const t = text.trim();
    if (!t) return;
    // What you typed stays in the box for when this answer is done.
    if (mainBusy) return showToast("Still on the last question: wait for its answer, or press Stop.");
    setText("");
    await ask(t, setText);
  }

  // The engine for the main agent (and for new agents): another one starts the main agent fresh on
  // it, since an engine can't take over another's conversation.
  async function pickAgent(id: string) {
    await pickMainEngine(id);
    input.current?.focus();
  }

  // Hold-to-talk button (every system; on macOS holding ⌥⌘ does the same). From the keyboard,
  // holding Space or Enter on it does the same as holding it down.
  async function talkStart(e: React.PointerEvent) {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    await startTalking();
  }
  function talkKey(e: React.KeyboardEvent, down: boolean) {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (down && !e.repeat && !holding.current) {
      byKey.current = true;
      startTalking();
    }
    if (!down) talkEnd();
  }
  async function startTalking() {
    holding.current = true;
    try {
      await call("voice.start", { source: "button" });
      if (!holding.current) call("voice.stop"); // released before the mic opened
    } catch (err) {
      holding.current = false;
      showToast(errorText(err));
    }
  }
  function talkEnd() {
    if (!holding.current) return;
    holding.current = false;
    byKey.current = false;
    call("voice.stop");
  }

  const installed = agents.filter((a) => a.installed);
  const keys = useStore((s) => keysLabel(s.prefs));
  const look = AGENT_LOOK[agent] ?? botLook(agent) ?? { short: agent.slice(0, 2) };
  const hint = listening
      ? "release to send · esc cancel"
      : mac
        ? `↩ send · hold ${keys} to talk`
        : "↩ send · hold the mic button to talk";

  return (
    <div ref={outer} className={glassy ? "" : "p-3"}>
      <div
        ref={card}
        style={{ borderRadius: radius }}
        className={`dm-card overflow-hidden ${glassy ? "bg-transparent" : "bg-white shadow-[0_14px_40px_rgba(0,0,0,.20),0_0_0_1px_rgba(0,0,0,.07)]"}`}
      >
        <div className="drag flex items-end gap-2.5 px-3.5 py-3">
          <span className="mb-[7px] shrink-0">
            <Logo busy={busy} />
          </span>
          <div className="min-w-0 flex-1">
            {listening || transcribing ? (
              <div className="flex h-9 items-center gap-3 text-[16px]">
                {listening ? <Level level={voice.level} /> : <Typing />}
                {listening && <span className="text-muted">Listening…</span>}
              </div>
            ) : (
              <textarea
                ref={input}
                rows={1}
                value={text}
                disabled={!ready || coreDown}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                  // ↑ with nothing typed: the last answer comes back beside the pointer.
                  if (e.key === "ArrowUp" && !text && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    window.hope.bar.last();
                  }
                }}
                placeholder={coreDown ? "Hope's core stopped. Quit and reopen it." : main?.preview ? "Ask a follow-up…" : "What should I do on your computer?"}
                className="no-drag field-sizing-content block max-h-40 min-h-9 w-full resize-none bg-transparent py-[7px] text-[16px] leading-[1.4] outline-none"
              />
            )}
          </div>
          <div className="mb-0.5 flex shrink-0 items-center gap-1.5">
            {busy ? (
              <button
                title="Stop"
                aria-label="Stop"
                onClick={() => activeId && call("threads.cancel", { id: activeId }).catch((err) => showToast(errorText(err)))}
                className="grid size-8 place-items-center rounded-full bg-ink text-white hover:bg-black">
                <Square size={12} fill="currentColor" />
              </button>
            ) : text.trim() && !listening ? (
              <button title="Send" aria-label="Send" onClick={submit} className="grid size-8 place-items-center rounded-full bg-ink text-white hover:bg-black">
                <ArrowUp size={17} />
              </button>
            ) : (
              <button
                title={mac ? `Hold to talk (or hold ${keys})` : "Hold to talk"}
                aria-label="Hold to talk"
                aria-pressed={listening}
                onPointerDown={talkStart}
                onPointerUp={talkEnd}
                onPointerCancel={talkEnd}
                onKeyDown={(e) => talkKey(e, true)}
                onKeyUp={(e) => talkKey(e, false)}
                // A key held on the button never comes up here once it has lost the keyboard: end
                // that hold. A mouse hold is the pointer's (captured), so a blur leaves it alone.
                onBlur={() => byKey.current && talkEnd()}
                className={`grid size-8 place-items-center rounded-full transition-colors ${
                  listening ? "bg-ink text-white" : "text-muted hover:bg-bubble hover:text-ink"
                }`}
              >
                <Mic size={17} />
              </button>
            )}
            <label title={bots.length ? "Engine or bot for the main agent" : "Engine for the main agent"} className="relative flex h-8 items-center gap-1.5 rounded-full border border-line pr-2.5 pl-1 text-[12.5px] font-medium hover:border-muted/50">
              <span className="grid size-6 place-items-center rounded-full bg-[#3a3a3c] font-pixel text-[11px] text-[#fff]">
                {look.short}
              </span>
              {agentName(agent)}
              {installed.length + bots.length > 1 && (
                <select value={agent} onChange={(e) => pickAgent(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Engine">
                  {bots.length ? (
                    <>
                      {installed.length > 0 && (
                        <optgroup label="Engines">
                          {installed.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {/* The user's own bots (Permissions › Bots), each on the engine it was given. */}
                      <optgroup label="Bots">
                        {bots.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </optgroup>
                    </>
                  ) : (
                    installed.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))
                  )}
                </select>
              )}
            </label>
            {main && (
              <button
                title="Start fresh"
                aria-label="Start fresh"
                disabled={mainBusy}
                onClick={async () => {
                  if (await startFresh(main.id)) showToast("Started fresh: the main agent's next message begins a new conversation.");
                  input.current?.focus();
                }}
                className="grid size-8 place-items-center rounded-full text-muted hover:bg-bubble hover:text-ink disabled:opacity-40"
              >
                <RotateCcw size={16} />
              </button>
            )}
            <button title="Open in Agents" aria-label="Open in Agents" onClick={() => window.hope.openMain(activeId ? `thread:${activeId}` : "chat")} className="grid size-8 place-items-center rounded-full text-muted hover:bg-bubble hover:text-ink">
              <Maximize2 size={15} />
            </button>
          </div>
        </div>

        {showFooter && (
        <div role="status" aria-live="polite" className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11.5px] text-muted">
          {refusal ? (
            <>
              <span title={refusal.message} className="truncate font-medium text-ink">
                {refusal.message}
              </span>
              {refusal.kind !== "unreachable" && (
                <button
                  onClick={() => {
                    set({ refusal: null });
                    window.hope.openMain("settings");
                  }}
                  className="shrink-0 font-semibold text-ink underline underline-offset-2"
                >
                  Open Account
                </button>
              )}
            </>
          ) : toast ? (
            <span className="font-medium text-ink">{toast}</span>
          ) : voice.state === "downloading" ? (
            <span className="truncate">Getting voice ready (one-time 190 MB download)… {voice.progress ?? 0}%</span>
          ) : voice.state === "error" && voice.message ? (
            <span title={voice.message} className="truncate font-medium text-ink">
              {voice.message}
            </span>
          ) : null}
          {/* A refusal needs the room more than the keys do. */}
          {!refusal && <span className="ml-auto shrink-0">{hint}</span>}
        </div>
        )}
      </div>
    </div>
  );
}
