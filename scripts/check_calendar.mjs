// Apple Calendar and Reminders read for real through a built app (macOS): its core asks its addon
// (EventKit), under the app's own permission, with the test agent. Counts and shapes only: never
// what an event or reminder says. The app is started through Launch Services (`open`), so macOS asks
// on the app's behalf, not the terminal's; the first run on a new build identity shows macOS's two
// boxes (click Allow). Its picture, page text and chat data are deleted unread.
//
//   node scripts/check_calendar.mjs [path/to/Dunebot.app]     (default: this Mac's out/ build)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("check_calendar: macOS only");
  process.exit(0);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.resolve(process.argv[2] ?? path.join(root, "out", `Dunebot-darwin-${process.arch}`, "Dunebot.app"));
if (!fs.existsSync(app)) throw new Error(`no app at ${app} (bun run package first)`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dunebot-calendar-check-"));
const shot = path.join(dir, "shot.png");
const env = {
  DUNEBOT_DATA_DIR: path.join(dir, "data"),
  DUNEBOT_SNAPSHOT: shot,
  DUNEBOT_SNAPSHOT_VIEW: "main",
  DUNEBOT_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "calendar-check.js"),
  DUNEBOT_SNAPSHOT_ADDON: "1",
  DUNEBOT_SNAPSHOT_MATERIAL: "none",
  DUNEBOT_CODEMAX: path.join(dir, "no-codemax"),
  DUNEBOT_APPROVAL_MIN_MS: "0",
};
const args = ["-n", "-W", ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), app];
const r = spawnSync("open", args, { encoding: "utf8", timeout: 300_000 });
let res = null;
try {
  res = JSON.parse(fs.readFileSync(shot.replace(/\.png$/, ".script.json"), "utf8"));
} catch {}
fs.rmSync(dir, { recursive: true, force: true });
if (!res) {
  console.log(`check_calendar: no answer from the app (open exit ${r.status ?? r.signal})`);
  process.exit(1);
}
const problems = [];
for (const s of res.steps.filter((s) => s.tool)) {
  const what = s.tool;
  if (s.result !== "done") problems.push(`${what}: ${s.error ?? s.result}`);
  else if (!s.fenced || !s.nowLine) problems.push(`${what}: not fenced, or no "Now:" line`);
  else if (s.tool === "apple_calendar_events" && !s.calendarsLine) problems.push(`${what}: no calendars listed`);
  else if (s.tool === "list_reminders" && !s.listsLine) problems.push(`${what}: no lists listed`);
}
for (const s of res.steps.filter((s) => s.tool))
  console.log(
    `${s.result === "done" ? "ok  " : "FAIL"} ${s.tool} (${s.secs} s): ${s.none ? "none" : `${s.shown ?? "?"} shown`}` +
      (s.tool === "apple_calendar_events" ? `, ${s.repeats} repeating, ${s.allDay} all-day, ${s.readOnly} read-only calendars` : `, ${s.overdue} overdue`) +
      `, ${s.withNotes} with notes`,
  );
console.log(problems.length ? `check_calendar: ${problems.join("; ")}` : "check_calendar: ok");
process.exit(problems.length ? 1 : 0);
