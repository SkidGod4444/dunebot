// Reading aloud and the Hope account (ui/src/speak.ts), in a build with Hope's server: voice comes
// with Hope's AI, so without it nothing is read aloud, and this computer's voice doesn't stand in.
// Before the first word from the app, it stays quiet too. (Without a server: check_speech.ts.)
// Usage: bun scripts/check_speech_account.ts
let failed = 0;
const eq = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failed++;
};
const access = (voice: boolean) => ({ ownAgent: true, hopeAI: voice, voice, selected: null, topUp: "none" });
let answer: (k: unknown) => void = () => {};
let onEvent: (m: any) => void = () => {};
(globalThis as any).window = {
  hope: {
    server: { known: () => new Promise((done) => (answer = done)) },
    onEvent: (fn: (m: any) => void) => {
      onEvent = fn;
      return () => {};
    },
  },
};
const { accountStopsVoice } = await import("../ui/src/speak");
const settle = () => new Promise((r) => setTimeout(r, 0));

eq("before the app's first word: quiet", accountStopsVoice(), true);
answer({ access: access(true) });
await settle();
eq("Hope's AI: reads aloud", accountStopsVoice(), false);
onEvent({ event: "hope.refused", kind: "no-plan", message: "…", origin: "user" });
eq("a refusal: quiet, this computer's voice too", accountStopsVoice(), true);
onEvent({ event: "hope.account", access: access(true) });
eq("credits back: reads aloud again", accountStopsVoice(), false);
onEvent({ event: "hope.account", access: access(false) });
eq("the own-agent plan: quiet", accountStopsVoice(), true);
onEvent({ event: "hope.account", reason: "unreachable" });
eq("the server out of reach: quiet", accountStopsVoice(), true);
onEvent({ event: "hope.account", reason: "signed-out" });
eq("signed out: quiet", accountStopsVoice(), true);

console.log(failed ? `${failed} failed` : "ALL PASS");
process.exit(failed ? 1 : 0);
