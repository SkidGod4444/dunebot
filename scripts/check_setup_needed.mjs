// When setup opens at launch (electron/setup-needed.mjs): until it's done, and after that only when
// macOS forgot an answer it had given at setup (the mic or notifications back to "not asked"). A
// question left unanswered at Done used to open setup at every launch, forever.
//   node scripts/check_setup_needed.mjs
import { answersNow, needsSetup } from "../electron/setup-needed.mjs";

let failed = 0;
const ok = (cond, what) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failed++;
};

const N = "not-determined";
const at = (mic, notifications) => answersNow(mic, notifications);
const cases = [
  // [done, answers at Done, mic now, notifications now, opens?, what]
  [false, "", "granted", "granted", true, "not done yet: opens"],
  [true, at("granted", "granted"), "granted", "granted", false, "done, all as it was: doesn't open"],
  [true, at(N, "granted"), N, "granted", false, "Done without answering the mic: doesn't open again"],
  [true, at("granted", N), "granted", N, false, "the notification prompt ignored at setup: doesn't open again"],
  [true, at("granted", "granted"), N, "granted", true, "macOS forgot the mic it had allowed: opens"],
  [true, at("denied", "granted"), N, "granted", true, "macOS forgot a mic it had refused: opens (asks again)"],
  [true, at("granted", "granted"), "granted", N, true, "macOS forgot notifications: opens"],
  [true, at("granted", "granted"), "denied", "granted", false, "turned off in System Settings since: doesn't open (Settings says so)"],
];
for (const [done, asked, mic, notifications, want, what] of cases) {
  const got = needsSetup({ done, asked, mic, notifications });
  ok(got === want, `${what} (${got})`);
}
// Set up before this was recorded: the answers as they are now stand in for them, once.
ok(needsSetup({ done: true, asked: undefined, mic: N, notifications: "granted" }) === false, "done before answers were kept: doesn't open for one left unanswered");

// Kept at each launch: an answer given since (the mic allowed from the bar) is added; one macOS
// forgot isn't overwritten by "not-determined".
ok(answersNow("granted", "granted", at(N, "granted")) === at("granted", "granted"), "an answer given after setup is kept from then on");
ok(answersNow(N, "granted", at("granted", "granted")) === at("granted", "granted"), "a forgotten answer stays on record (setup keeps opening until it's answered)");

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
