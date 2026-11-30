// find_location's answer straight from the addon (native/dunebot_native.node), asked and waited for
// as the app does (electron/main.mjs findLocation): a status the app knows, in the time it waits, and
// never the place itself in the output (only how far it is from --expect).
//
//   node scripts/check_location.mjs                    any known status, in time
//   node scripts/check_location.mjs --status nokey     that status (macOS under plain node: no Info.plist reason)
//   node scripts/check_location.mjs --expect 52.5,13.4 found, within 0.001° of there (a test desktop's fixed place)
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const addon = createRequire(import.meta.url)(path.join(root, "native", "dunebot_native.node"));
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const wantStatus = arg("--status");
const expect = arg("--expect")?.split(",").map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const poll = () => JSON.parse(addon.locationPoll());

// The app's own limits: 30 s for the system's box, then 12 s for a position (3 s more after the first).
const KNOWN = ["located", "denied", "off", "nokey", "error", "waiting", "asking"];
const started = Date.now();
if (!addon.locationStart()) {
  console.log("location: this system can't be asked (locationStart said no)");
  process.exit(wantStatus === "unsupported" ? 0 : 1);
}
// As the app: "asking" may come a moment after "waiting" (Windows and Linux ask on their own thread);
// the 12 s count from when the box goes.
let s;
let from = Date.now();
let firstAt = 0;
for (;;) {
  s = poll();
  if (s.status === "asking") {
    if (Date.now() - started > 30_000) break;
    from = Date.now();
  } else {
    if (!["waiting", "located"].includes(s.status)) break;
    if (s.latitude !== undefined) {
      firstAt ||= Date.now();
      if (s.accuracy <= 100 || Date.now() - firstAt > 3000) break;
    }
    if (Date.now() - from > 12_000) break;
  }
  await sleep(200);
}
addon.locationStop();
const secs = ((Date.now() - started) / 1000).toFixed(1);
const status = s.status === "waiting" ? "nofix" : s.status === "asking" ? "unanswered" : s.status;
let line = `location: ${status} in ${secs} s`;
if (s.latitude !== undefined) line += `, ±${Math.round(s.accuracy)} m, ${s.fixes} fix(es), ${Math.round(s.age ?? 0)} s old`;
if (s.message) line += ` (${s.message})`;
console.log(line);

const fail = (why) => {
  console.log(`FAIL: ${why}`);
  process.exit(1);
};
if (!KNOWN.includes(s.status)) fail(`"${s.status}" isn't a status the app knows`);
if (s.latitude !== undefined && !(Math.abs(s.latitude) <= 90 && Math.abs(s.longitude) <= 180 && s.accuracy >= 0)) fail("the position is out of range");
if (wantStatus && status !== wantStatus) fail(`wanted ${wantStatus}`);
if (expect) {
  if (s.latitude === undefined) fail("no position, but the test desktop has one");
  const off = Math.max(Math.abs(s.latitude - expect[0]), Math.abs(s.longitude - expect[1]));
  console.log(`location: ${off.toFixed(5)}° from where the test desktop is`);
  if (off > 0.001) fail("not where the test desktop is");
}
console.log("ok");
