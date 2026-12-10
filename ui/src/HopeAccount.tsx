import { useCallback, useEffect, useState } from "react";
import { errorText } from "./errors";
import { set, useStore } from "./store";

/** An amount from Hope's server (cents) in the user's own way of writing money. */
function money(cents: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** A start the Hope account refused (core/src/hope_gate.rs): why, and the way to fix it. Stays
 *  until dismissed or the account changes (a plan started, credits in). */
export function RefusalCard({ className = "" }: { className?: string }) {
  const refusal = useStore((s) => s.refusal);
  if (!refusal) return null;
  const fixable = refusal.kind !== "unreachable";
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-2xl border border-line bg-white px-4 py-3 text-[13.5px] shadow-lg ${className}`}>
      <p className="flex-1 leading-snug text-ink">{refusal.message}</p>
      {fixable && (
        <button
          onClick={() => {
            set({ refusal: null });
            window.hope.openMain("settings");
          }}
          className="h-8 shrink-0 rounded-full bg-ink px-3.5 text-[13px] font-semibold text-white hover:bg-black"
        >
          Open Account
        </button>
      )}
      <button onClick={() => set({ refusal: null })} aria-label="Dismiss" className="h-8 shrink-0 rounded-full px-2 text-muted hover:text-ink">
        ✕
      </button>
    </div>
  );
}

/** Settings › Account in a build with Hope's server: the plans, credits and billing. Everything
 *  shown comes from the server (prices too); payment happens in the browser. */
export function HopePlans() {
  const known = useStore((s) => s.hopeKnown);
  const [acct, setAcct] = useState<HopeAccount | null | undefined>(undefined);
  const [busy, setBusy] = useState<HopePage | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(() => {
    window.hope.server
      ?.account()
      .then(setAcct)
      .catch(() => setAcct({ unreachable: true }));
  }, []);
  // Again whenever the account changes (a payment arrived, signed in or out).
  const news = JSON.stringify(known ?? null);
  useEffect(load, [load, news]);

  const open = async (kind: HopePage) => {
    setBusy(kind);
    setSaid(null);
    try {
      const r = await window.hope.server!.open(kind);
      setSaid(r.error ?? "Finish in your browser. This page updates when the payment arrives.");
    } catch (e) {
      setSaid(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const button = (kind: HopePage, label: string, quiet = false) => (
    <button
      disabled={busy !== null}
      onClick={() => open(kind)}
      className={`h-9 shrink-0 rounded-full px-4 text-[13.5px] font-semibold disabled:opacity-50 ${quiet ? "border border-line hover:bg-black/[.04]" : "bg-ink text-white hover:bg-black"}`}
    >
      {busy === kind ? "Opening…" : label}
    </button>
  );

  if (acct === null) return null;
  if (acct === undefined) return <p className="px-4 py-3.5 text-[13px] text-muted">Checking your plan…</p>;
  if (acct.unreachable)
    return (
      <div className="flex items-center gap-4 px-4 py-3.5">
        <p className="flex-1 text-[13px] text-muted">Hope can't reach its server, so it can't check your plan. Nothing runs until it's back.</p>
        <button onClick={load} className="h-9 rounded-full border border-line px-4 text-[13.5px] font-semibold hover:bg-black/[.04]">
          Try again
        </button>
      </div>
    );
  if (!acct.signedIn || !acct.access || !acct.prices) return <p className="px-4 py-3.5 text-[13px] text-muted">Sign in above to pick a plan. Until then, Hope doesn't run.</p>;

  const { access, prices } = acct;
  const tax = prices.taxOnTop ? " plus tax" : "";
  const credits = acct.credits?.available ?? 0;
  const startedHopeAi = access.hopeAI || credits > 0 || access.topUp !== "none" || access.selected === "hope_ai";
  const own = acct.ownAgent;
  const paidThrough = own?.paidThrough ? new Date(own.paidThrough).toLocaleDateString(undefined, { dateStyle: "medium" }) : null;
  return (
    <>
      <div className="px-4 py-3.5">
        <div className="flex items-center gap-4">
          <div className="flex-1">
            <span className="text-[15px] font-medium">Hope's AI</span>
            <p className="mt-0.5 text-[13px] text-muted">
              {startedHopeAi
                ? `${credits.toLocaleString(undefined, { maximumFractionDigits: 2 })} credits left. When they run low, Hope adds ${prices.topUp.credits} for ${money(prices.topUp.cents, prices.currency)}${tax} from your card. Your own agents and voice come with it while you have credits.`
                : `Claude through Hope, voice, and your own agents too. ${money(prices.start.cents, prices.currency)}${tax} for ${prices.start.credits} credits, then ${prices.topUp.credits} more for ${money(prices.topUp.cents, prices.currency)}${tax} each time they run low.`}
            </p>
            {access.topUp === "pending" && <p className="mt-1 text-[13px] text-muted">Adding credits from your card…</p>}
            {access.topUp === "card_failed" && <p className="mt-1 text-[13px] font-medium text-ink">Your card was refused, so no more credits were added. Update it to go on.</p>}
          </div>
          {access.topUp === "card_failed" ? button("card", "Update card") : startedHopeAi ? button("portal", "Billing", true) : button("start", "Start")}
        </div>
      </div>
      {(!access.hopeAI || own?.access) && (
        <div className="px-4 py-3.5">
          <div className="flex items-center gap-4">
            <div className="flex-1">
              <span className="text-[15px] font-medium">Your own agent</span>
              <p className="mt-0.5 text-[13px] text-muted">
                {own?.access
                  ? `Paid through ${paidThrough}${own.renews ? ", and renews then." : ". It doesn't renew."}`
                  : own?.status === "on_hold"
                    ? "Your last payment didn't go through, so the plan is paused. Update your card to go on."
                    : `Claude Code, Codex or your own API key, without Hope's AI or voice. ${money(prices.ownAgent.cents, prices.currency)} a ${prices.ownAgent.every}${tax}.`}
              </p>
            </div>
            {own?.status === "on_hold" ? button("ownAgentCard", "Update card") : own?.access ? button("portal", "Manage", true) : button("ownAgent", "Start")}
          </div>
        </div>
      )}
      {said && <p className="px-4 py-3 text-[13px] text-muted">{said}</p>}
    </>
  );
}
