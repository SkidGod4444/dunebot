// "Beta" beside a feature that's new and so far tried only on test machines (CI's), not on a real
// computer (the user's choice, 2026-12-02). The core says which permissions are beta (policy.rs
// `Action::BETA`); a feature with no permission of its own (an account, a file kind) uses these too.
export const BETA_NOTE = "Beta: new, and so far tried only on test machines.";

export function BetaPill() {
  return (
    <span title={BETA_NOTE} className="rounded-full border border-line px-1.5 py-px align-middle text-[11px] font-medium text-muted">
      Beta
    </span>
  );
}
