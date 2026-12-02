import { useEffect, useState } from "react";
import { call, errorText, setMode, useStore } from "./store";
import { BETA_NOTE, BetaPill } from "./Beta";
import { lockedBy, Segmented } from "./ui";

/** One account as the core describes it. Pages never see a token, a key or a client secret. */
type Account = {
  source: string;
  label: string;
  state: "off" | "connecting" | "connected" | "reconnect";
  account?: string | null;
  tools: number;
  error?: string | null;
  help: string;
  /** What connecting takes: nothing (the browser), the user's own app's client ID, or a key. */
  needs: "nothing" | "client" | "key";
  secret: "none" | "required" | "optional";
  /** Slack and Microsoft 365: the Redirect URL the user's own app must list. */
  redirect?: string | null;
};

/** Each account's permissions for changes (sending, drafting, creating, posting). */
export const CONNECTOR_ACTIONS: Record<string, string[]> = {
  slack: ["slack-write"],
  gmail: ["gmail-write"],
  notion: ["notion-write"],
  calendar: ["calendar-write"],
  x: ["x-post"],
  microsoft: ["outlook-mail-write", "outlook-calendar-write"],
};
const CHANGE_ACTIONS = new Set(Object.values(CONNECTOR_ACTIONS).flat());

/** A line under a connected account's row, where it does less than its name suggests. */
const PROMISE: Record<string, string> = {
  microsoft: "Never sends: drafts wait in Outlook for you to send. Events are added with nobody invited. OneDrive is read only.",
};
export const isConnectorAction = (action: string) => CHANGE_ACTIONS.has(action);

const CHOICES = [
  ["ask", "Ask me"],
  ["always", "Always"],
  ["never", "Never"],
] as const;


/** Permissions › Connectors: the user's Slack, Gmail, Notion, Google Calendar, X and Microsoft 365. */
export function Connectors() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [failed, setFailed] = useState("");
  const load = () =>
    call<{ accounts: Account[] }>("connectors.list").then(
      (r) => {
        setAccounts(r.accounts);
        setFailed("");
      },
      (e) => setFailed(errorText(e)),
    );
  useEffect(() => {
    load();
    return window.dunebot.onEvent((m) => {
      if (m?.event === "connectors.changed") load();
    });
  }, []);
  return (
    <div className="rounded-2xl border border-line">
      <p className="px-4 pt-3.5 pb-1 text-[13px] text-muted">
        Dune Bot reads an account only when you ask for it in a chat ("check my Slack"), never because an email, a message or a page says to. Sending,
        drafting, posting or changing anything follows the choice under each account: Ask me shows a card first. Sign-ins stay on this computer, locked by{" "}
        {lockedBy()}.
      </p>
      <div className="divide-y divide-line">
        {accounts?.map((a) => <AccountRow key={a.source} a={a} onChange={(list) => setAccounts(list)} />)}
        {!accounts && failed && (
          <div role="alert" className="flex items-center gap-4 px-4 py-3.5">
            <span className="min-w-0 flex-1 text-[13px] text-ink">Couldn't list your accounts: {failed}</span>
            <button onClick={load} className="h-8 rounded-full px-3 text-[13px] font-semibold text-ink hover:bg-black/[.05]">
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function AccountRow({ a, onChange }: { a: Account; onChange: (list: Account[]) => void }) {
  const modes = useStore((s) => s.modes);
  const changes = (CONNECTOR_ACTIONS[a.source] ?? []).map((k) => modes.find((m) => m.action === k)).filter((m) => !!m);
  const beta = changes.some((m) => m.beta);
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  // X's key and a first sign-in with the user's own app are typed in first; Reconnect reuses the app.
  const asksFirst = a.needs === "key" || (a.needs === "client" && (a.state === "off" || !!a.error));
  const run = async (method: string, params: Record<string, unknown> = {}) => {
    setBusy(true);
    setProblem("");
    try {
      const r = await call<{ accounts: Account[] }>(method, { source: a.source, ...params });
      onChange(r.accounts);
      setOpen(false);
      setClientId("");
      setClientSecret("");
      setKey("");
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const start = () => (asksFirst ? setOpen(true) : run("connectors.connect"));
  const status =
    a.state === "connected"
      ? a.account
        ? `Connected to ${a.account}`
        : "Connected"
      : a.state === "connecting"
        ? "Waiting for your browser…"
        : a.state === "reconnect"
          ? "Sign-in stopped working"
          : "Not connected";
  const canSend =
    a.needs === "key" ? key.trim().length > 0 : a.needs === "client" ? clientId.trim().length > 0 && (a.secret !== "required" || clientSecret.trim().length > 0) : true;
  const error = problem || a.error || "";
  return (
    <div className="px-4 py-3.5">
      <div className="flex items-center gap-4">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-[15px] font-medium">
          <span>{a.label}</span>
          {beta && <BetaPill />}
        </span>
        <span title={status} className={`min-w-0 max-w-[60%] truncate text-[13px] ${a.state === "off" ? "text-muted" : "text-ink"}`}>
          {status}
        </span>
        {a.state === "connecting" && (
          <button onClick={() => run("connectors.cancel")} disabled={busy} className="h-8 rounded-full px-3 text-[13px] font-semibold text-ink hover:bg-black/[.05]">
            Cancel
          </button>
        )}
        {(a.state === "off" || a.state === "reconnect") && !open && (
          <button onClick={start} disabled={busy} className="h-8 rounded-full px-3 text-[13px] font-semibold text-ink hover:bg-black/[.05]">
            {a.state === "reconnect" ? "Reconnect" : "Connect"}
          </button>
        )}
        {(a.state === "connected" || a.state === "reconnect") && (
          <button onClick={() => run("connectors.disconnect")} disabled={busy} className="h-8 rounded-full px-3 text-[13px] font-semibold text-ink hover:bg-black/[.05]">
            Disconnect
          </button>
        )}
      </div>
      {beta && <p className="mt-1 text-[12px] text-muted">{BETA_NOTE}</p>}
      {a.state === "connected" &&
        changes.map((change) => (
          <div key={change.action} className="mt-2.5 flex items-center gap-4">
            <span className="flex-1 text-[13px] text-muted">{change.label}</span>
            <Segmented small label={change.label} value={change.mode} options={CHOICES} onChange={(k) => setMode(change.action, k)} />
          </div>
        ))}
      {a.state === "connected" && PROMISE[a.source] && <p className="mt-1.5 text-[13px] text-muted">{PROMISE[a.source]}</p>}
      {open && (a.state === "off" || a.state === "reconnect") && (
        <form
          className="mt-2.5 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSend) return;
            if (a.needs === "key") run("connectors.connect", { key });
            else if (a.needs === "client") run("connectors.connect", { clientId, ...(clientSecret.trim() && a.secret !== "none" ? { clientSecret } : {}) });
            else run("connectors.connect");
          }}
        >
          <p className="text-[13px] text-muted">{a.help}</p>
          {a.redirect && (
            <p className="text-[13px] text-muted">
              Redirect URL: <code className="font-mono text-[12px] text-ink select-text">{a.redirect}</code>
            </p>
          )}
          {a.needs === "key" && (
            <input
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste a bearer token from console.x.com"
              className="h-9 min-w-0 rounded-full border border-line bg-transparent px-3.5 text-[14px] outline-none placeholder:text-muted"
            />
          )}
          {a.needs === "client" && (
            <>
              <input
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Client ID"
                className="h-9 min-w-0 rounded-full border border-line bg-transparent px-3.5 text-[14px] outline-none placeholder:text-muted"
              />
              {a.secret !== "none" && (
                <input
                  type="password"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={a.secret === "required" ? "Client secret" : "Client secret (only if PKCE is off)"}
                  className="h-9 min-w-0 rounded-full border border-line bg-transparent px-3.5 text-[14px] outline-none placeholder:text-muted"
                />
              )}
            </>
          )}
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-full px-3 text-[13px] font-semibold text-ink hover:bg-black/[.05]">
              Not now
            </button>
            <button disabled={!canSend || busy} className="h-9 rounded-full bg-ink px-4 text-[13.5px] font-semibold text-white hover:bg-black disabled:bg-muted/40">
              {a.needs === "key" ? "Save" : "Open sign-in"}
            </button>
          </div>
        </form>
      )}
      {!open && a.state === "off" && a.needs === "nothing" && <p className="mt-1.5 text-[13px] text-muted">{a.help}</p>}
      {error && <p className="mt-1.5 text-[13px] font-medium text-ink">{error}</p>}
    </div>
  );
}
