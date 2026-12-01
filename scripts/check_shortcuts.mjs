// One real run of the user's own test shortcut through a built app (macOS): its core lists the
// user's shortcuts and runs "Dune Bot test" by its id through macOS's shortcuts command, with the
// test agent. Only with the user's yes, after they made that shortcut (two actions: Show
// Notification, then Stop and Output set to Shortcut Input). Prints only Dune Bot's answers about
// that one shortcut: never another shortcut's name. The app is started through Launch Services
// (`open`), so macOS treats it as the app, not the terminal. Its picture and data are deleted.
//
//   node scripts/check_shortcuts.mjs [path/to/Dunebot.app]     (default: this Mac's out/ build)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("check_shortcuts: macOS only");
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const given = process.argv.slice(2).find((a) => !a.startsWith("--"));
const app = path.resolve(given ?? path.join(root, "out", `Dunebot-darwin-${process.arch}`, "Dunebot.app"));
if (!fs.existsSync(app)) throw new Error(`no app at ${app} (bun run package first)`);
const found = spawnSync("shortcuts", ["list"], { encoding: "utf8" }).stdout.split("\n").filter((l) => l === "Dune Bot test").length;
if (found !== 1) {
  console.log(`check_shortcuts: make one shortcut named "Dune Bot test" first (found ${found})`);
  process.exit(1);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dunebot-shortcuts-check-"));
const shot = path.join(dir, "shot.png");
const env = {
  DUNEBOT_DATA_DIR: path.join(dir, "data"),
  DUNEBOT_SNAPSHOT: shot,
  DUNEBOT_SNAPSHOT_VIEW: "main",
  DUNEBOT_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "shortcuts-run.js"),
  DUNEBOT_SNAPSHOT_MATERIAL: "none",
  DUNEBOT_CODEMAX: path.join(dir, "no-codemax"),
  DUNEBOT_APPROVAL_MIN_MS: "0",
};
const args = ["-n", "-W", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), app];
const r = spawnSync("open", args, { encoding: "utf8", timeout: 400_000 });
let res = null;
try {
  res = JSON.parse(fs.readFileSync(shot.replace(/\.png$/, ".script.json"), "utf8"));
} catch {}
fs.rmSync(dir, { recursive: true, force: true });
if (!res) {
  console.log(`check_shortcuts: no answer from the app (open exit ${r.status ?? r.signal})`);
  process.exit(1);
}
for (const c of res.cards) console.log(`card: ${c}`);
for (const s of res.steps.filter((s) => s.result)) console.log(`${s.result === "done" ? "ok  " : "FAIL"} ${s.step} (${s.secs} s):\n  ${s.lines.join("\n  ")}`);
console.log(`activity log: ${JSON.stringify(res.ledger)}`);
const problems = [];
const list = res.steps.find((s) => s.step === "list");
const run = res.steps.find((s) => s.step === "run");
if (list?.result !== "done" || !list.lines.some((l) => l === "- Dune Bot test")) problems.push("the list doesn't have it");
if (res.cards.length !== 1 || !res.cards[0].startsWith('Shortcuts: run "Dune Bot test"')) problems.push(`${res.cards.length} cards`);
if (run?.result !== "done") problems.push("the run failed");
else if (!run.echoed) problems.push("its output isn't the input it was given");
console.log(problems.length ? `check_shortcuts: ${problems.join("; ")}` : "check_shortcuts: ok. A notification from the test shortcut should have shown.");
process.exit(problems.length ? 1 : 0);
