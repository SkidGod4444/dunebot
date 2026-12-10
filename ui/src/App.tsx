import { useEffect } from "react";
import { CalendarClock, History, Search, Settings, ShieldCheck, Square, SquarePen, Wrench } from "lucide-react";
import { agentName, call, errorText, get, isOwnAgent, markSeen, openThread, set, shownState, STATE_TEXT, toast, useStore, type AgentState, type Thread } from "./store";
import { RefusalCard } from "./HopeAccount";
import { MascotAvatar, type Dot } from "./parts";
import { plainPreview } from "./reply";
import { Activity } from "./Activity";
import { Fixes } from "./Fixes";
import { Permissions } from "./Permissions";
import { Schedules } from "./Schedules";
import { SettingsPage } from "./Settings";
import { NewChat, ThreadView } from "./chat";
import { when } from "./format";

export function App() {
  const view = useStore((s) => s.view);
  const coreDown = useStore((s) => s.coreDown);
  const toastText = useStore((s) => s.toast);
  // ⌘, (Ctrl+, off the Mac) opens Settings, as in other apps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "," && (window.hope.platform === "darwin" ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        set({ view: "settings" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The agent open in front of you: what it finishes is seen (not news on the screen's edge), and so
  // is what it finished while you were away, once you're back.
  useEffect(() => {
    const looking = (id?: string) => {
      const s = get();
      return document.hasFocus() && s.view === "chat" && !!s.activeId && (!id || s.activeId === id);
    };
    const back = () => looking() && markSeen(get().activeId!);
    const off = window.hope.onEvent((m) => {
      if (m.event === "turn.ended" && looking(String(m.threadId))) call("threads.seen", { id: m.threadId }).catch(() => {});
    });
    window.addEventListener("focus", back);
    return () => {
      off();
      window.removeEventListener("focus", back);
    };
  }, []);
  return (
    <div className="flex h-full overflow-hidden font-sans text-ink select-none">
      <Sidebar />
      <main className="relative flex min-w-0 flex-1 flex-col bg-white">
        {coreDown && (
          <div role="alert" className="bg-ink/10 px-4 py-2 text-center text-[13px] font-medium text-ink">
            Hope's core stopped. Restart the app to continue.
          </div>
        )}
        {view === "chat" && <ThreadView />}
        {view === "new" && <NewChat />}
        {view === "permissions" && <Permissions />}
        {view === "settings" && <SettingsPage />}
        {view === "activity" && <Activity />}
        {view === "fixes" && <Fixes />}
        {view === "schedules" && <Schedules />}
        {/* Refused by the Hope account: why, and the way to the account page. */}
        <RefusalCard className="absolute bottom-40 left-1/2 z-20 w-[min(560px,calc(100%-48px))] -translate-x-1/2" />
        {/* Always there, so a screen reader hears each toast as it comes. */}
        <div role="status" aria-live="polite">
          {toastText && (
            // A long message wraps in a box (a pill grew into a tall oval).
            <div className="pointer-events-none absolute bottom-28 left-1/2 w-max max-w-[min(520px,calc(100%-48px))] -translate-x-1/2 rounded-2xl bg-ink px-4 py-2 text-center text-[13px] leading-snug text-white shadow-lg">
              {toastText}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function Sidebar() {
  const threads = useStore((s) => s.threads);
  const activeId = useStore((s) => s.activeId);
  const view = useStore((s) => s.view);
  const busy = useStore((s) => s.busy);
  const waiting = useStore((s) => s.waiting);
  const query = useStore((s) => s.query);
  const mac = useStore((s) => s.platform) === "darwin";
  const ready = useStore((s) => s.ready);
  const q = query.trim().toLowerCase();
  const own = threads.filter(isOwnAgent);
  // The main agent first (the one ⌥⌘ talks to), then the newest.
  const agents = [...own.filter((t) => t.main), ...own.filter((t) => !t.main)];
  // A search looks through every chat, those filed under an agent or a schedule too.
  const found = q ? threads.filter((t) => (t.title + " " + t.preview).toLowerCase().includes(q)) : null;
  const under = (id: string) => threads.filter((t) => t.parent === id);
  const stateOf = (t: Thread, overall = true) => shownState(t, !!busy[t.id], (waiting[t.id] ?? 0) > 0, overall);
  const runsNeedYou = threads.some((t) => t.schedule != null && stateOf(t) !== "idle" && stateOf(t) !== "working");
  const row = (t: Thread, overall = true) => (
    <AgentRow key={t.id} t={t} active={view === "chat" && t.id === activeId} state={stateOf(t, overall)} />
  );
  return (
    <aside className="dm-sidebar flex w-[268px] shrink-0 flex-col border-r border-line bg-side">
      <div className={`drag flex h-[56px] shrink-0 items-center pr-3 ${mac ? "pl-[86px]" : "pl-4"}`}>
        <span className="font-pixel text-[21px] leading-none text-ink">hope</span>
        <button
          onClick={() => set({ view: "new", activeId: null })}
          title="New agent"
          aria-label="New agent"
          className="ml-auto grid size-8 place-items-center rounded-lg text-ink/70 hover:bg-black/5 hover:text-ink"
        >
          <SquarePen size={18} />
        </button>
      </div>
      <div className="px-3 pb-2">
        <label className="flex h-9 items-center gap-2 rounded-xl bg-black/[.045] px-3 text-muted focus-within:bg-white focus-within:ring-1 focus-within:ring-line">
          <Search size={15} />
          <input
            value={query}
            onChange={(e) => set({ query: e.target.value })}
            onKeyDown={(e) => e.key === "Escape" && query && set({ query: "" })}
            aria-label="Search agents"
            placeholder="Search agents"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none"
          />
        </label>
      </div>
      <nav aria-label="Agents" className="flex-1 overflow-y-auto px-2 pb-2">
        {found
          ? found.map((t) => row(t, false))
          : agents.map((t) => {
              // What it handed to its bots shows under it while that's open, still going or news.
              const kids = under(t.id).filter((c) => c.id === activeId || t.id === activeId || stateOf(c, false) !== "idle");
              return (
                <div key={t.id}>
                  {row(t)}
                  {kids.length > 0 && (
                    <div role="group" aria-label={`Asked by ${t.title}`} className="mb-1 ml-[30px] border-l border-line pl-2">
                      {kids.map((c) => (
                        <FiledRow key={c.id} t={c} active={view === "chat" && c.id === activeId} state={stateOf(c, false)} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
        {/* Not before the agents are read: no "No agents yet." flash on start. */}
        {ready && !agents.length && !found && <p className="px-3 pt-6 text-center text-[13px] text-muted">No agents yet.</p>}
        {found && !found.length && (
          <p role="status" className="px-3 pt-6 text-center text-[13px] text-muted">
            No agents match “{query.trim()}”.
          </p>
        )}
      </nav>
      <StopAll count={Object.values(busy).filter(Boolean).length} />
      <div className="border-t border-line p-2">
        <SideButton icon={<History size={17} />} label="Activity" active={view === "activity"} onClick={() => set({ view: "activity" })} />
        <SideButton icon={<Wrench size={17} />} label="Fixes" active={view === "fixes"} onClick={() => set({ view: "fixes" })} />
        <SideButton
          icon={<CalendarClock size={17} />}
          label="Schedules"
          note={runsNeedYou ? "a run has news" : undefined}
          active={view === "schedules"}
          onClick={() => set({ view: "schedules" })}
        />
        <SideButton icon={<ShieldCheck size={17} />} label="Permissions" active={view === "permissions"} onClick={() => set({ view: "permissions" })} />
        <SideButton icon={<Settings size={17} />} label="Settings" active={view === "settings"} onClick={() => set({ view: "settings" })} />
      </div>
    </aside>
  );
}

/** While any agent is working: how many, and one button that stops them all. */
function StopAll({ count }: { count: number }) {
  if (!count) return null;
  return (
    <div className="mx-2 mb-2 flex items-center gap-2 rounded-xl bg-black/[.045] px-3 py-2 text-[13px]">
      <span className="size-2 animate-pulse rounded-full bg-brand" />
      <span className="text-ink">{count === 1 ? "1 agent working" : `${count} agents working`}</span>
      <button
        onClick={() => call("agents.stopAll").catch((e) => toast(errorText(e)))}
        className="ml-auto flex h-7 items-center gap-1 rounded-full px-2.5 font-medium text-ink hover:bg-black/5"
      >
        <Square size={11} fill="currentColor" />
        {count === 1 ? "Stop" : "Stop all"}
      </button>
    </div>
  );
}

/** `note`: something there wants a look (a dot, and said to a screen reader). */
function SideButton({ icon, label, note, active, onClick }: { icon: React.ReactNode; label: string; note?: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-current={active ? "page" : undefined} className={`flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-[14px] font-medium ${active ? "bg-white text-ink shadow-[0_1px_2px_rgba(0,0,0,.06)]" : "text-ink/70 hover:bg-black/[.04]"}`}>
      {icon}
      {label}
      {note && (
        <span className="ml-auto size-2 rounded-full bg-ink">
          <span className="sr-only">: {note}</span>
        </span>
      )}
    </button>
  );
}

const DOT: Partial<Record<AgentState, Dot>> = { "needs-you": "waiting", working: "busy", failed: "failed", done: "done" };

/** An agent: its own mascot with what it's doing, its name, and what it's doing or last said. */
function AgentRow({ t, active, state }: { t: Thread; active: boolean; state: AgentState }) {
  const news = state !== "idle" && state !== "working";
  return (
    <button
      onClick={() => openThread(t.id).catch((e) => toast(errorText(e)))}
      aria-current={active ? "page" : undefined}
      className={`mb-0.5 flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left ${active ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,.06)]" : "hover:bg-black/[.04]"}`}
    >
      <MascotAvatar id={t.id} state={state} main={t.main} size={38} dot={DOT[state]} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-[14.5px] font-semibold">{t.title}</span>
          {t.main && (
            <span title="The main agent: ⌥⌘ talks to this one" className="shrink-0 rounded-full bg-black/[.06] px-1.5 text-[10.5px] font-semibold tracking-wide text-ink/70 uppercase">
              Main
            </span>
          )}
          <span className="ml-auto shrink-0 text-[12px] text-muted">{when(t.updatedAt)}</span>
        </span>
        <span className={`block truncate text-[13px] ${news ? "font-medium text-ink" : "text-muted"}`}>
          {/* Done: its last words, in bold (the dot says done). */}
          {state === "done" ? plainPreview(t.preview) || STATE_TEXT.done : STATE_TEXT[state] || plainPreview(t.preview) || agentName(t.agent)}
        </span>
      </span>
    </button>
  );
}

/** A chat filed under an agent (what it asked one of your bots): its name and what it's doing. */
function FiledRow({ t, active, state }: { t: Thread; active: boolean; state: AgentState }) {
  return (
    <button
      onClick={() => openThread(t.id).catch((e) => toast(errorText(e)))}
      aria-current={active ? "page" : undefined}
      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] ${active ? "bg-white shadow-[0_1px_2px_rgba(0,0,0,.06)]" : "hover:bg-black/[.04]"}`}
    >
      <MascotAvatar id={t.agent} state={state} size={20} dot={DOT[state]} />
      <span className="truncate font-medium">{agentName(t.agent)}</span>
      <span className="ml-auto shrink-0 text-[12px] text-muted">{STATE_TEXT[state] || when(t.updatedAt)}</span>
    </button>
  );
}
