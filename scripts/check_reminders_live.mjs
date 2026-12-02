// A quick reminder shown for real, on CI's Windows and Linux machines only: it puts a real
// notification on the screen, so never on anybody's own computer (and not the Mac runner, where a
// person must allow notifications first). A made-up reminder is set a minute ahead through the core
// (the test agent's `nudge`); then the app itself (electron/main.mjs: its self-check with
// DUNEBOT_LIVE_REMINDER, no windows) runs while the core's clock (DUNEBOT_REMINDER_CLOCK) passes that
// minute, so the core says it's due and the app's own notify() calls the system. Checked: the call
// was made and didn't throw; the reminder came due once, on time, and not again after a restart; the
// database has it shown; no log has its words. Whether a banner appeared can't be checked: what the
// system answered ("shown" or "failed", if anything) is printed, not judged.
// Usage, on CI: node scripts/check_reminders_live.mjs (Linux: under xvfb-run, with a session bus and
// a notification service).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

if (process.env.CI !== "true" || process.platform === "darwin") {
  console.log("check_reminders_live: runs on CI's Windows and Linux machines only (it shows a real notification)");
  process.exit(0);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const win = process.platform === "win32";
const coreBin = process.env.DUNEBOT_CORE || path.join(root, "core", "target", "debug", `dunebot-core${win ? ".exe" : ""}`);
const electron = createRequire(import.meta.url)("electron"); // Electron itself (its path)
const data = fs.mkdtempSync(path.join(os.tmpdir(), "dunebot-reminder-live-"));
const clockFile = path.join(data, "clock.txt");
const setClock = (t) => fs.writeFileSync(clockFile, String(t));
const TEXT = "Made-up reminder for the CI check: stretch";
const env = { ...process.env, DUNEBOT_DATA_DIR: data, DUNEBOT_REMINDER_CLOCK: clockFile, DUNEBOT_REMINDER_TICK_MS: "200", DUNEBOT_APPROVAL_MIN_MS: "0" };

let failed = 0;
const ok = (cond, what) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failed++;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(secs, cond) {
  const end = Date.now() + secs * 1000;
  while (Date.now() < end) {
    if (cond()) return true;
    await wait(100);
  }
  return cond();
}
let appProc = null;
function stopApp() {
  if (!appProc || appProc.exitCode !== null || appProc.signalCode !== null) return;
  if (win) spawnSync("taskkill", ["/pid", String(appProc.pid), "/T", "/F"], { stdio: "ignore" });
  else appProc.kill("SIGTERM");
}
setTimeout(() => {
  console.log("check_reminders_live: timed out");
  stopApp();
  process.exit(1);
}, 240_000);

// ---------- the core alone, as the app would talk to it ----------
function startCore() {
  const c = { p: spawn(coreBin, [], { env, stdio: ["pipe", "pipe", "pipe"] }), events: [], answers: new Map(), n: 0, log: "" };
  c.p.stderr.on("data", (d) => (c.log += d));
  createInterface({ input: c.p.stdout }).on("line", (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id !== undefined && ("result" in m || "error" in m)) c.answers.set(m.id, m);
    else if (m.event) c.events.push(m);
    // Notifications on, as far as the core asks (it's the app below that shows one).
    if (m.event === "notifications.check") send(c, "notifications.result", { requestId: m.requestId, status: "granted" });
  });
  return c;
}
function send(c, method, params) {
  const id = ++c.n;
  c.p.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  return id;
}
async function call(c, method, params = {}) {
  const id = send(c, method, params);
  await until(60, () => c.answers.has(id));
  const m = c.answers.get(id);
  if (!m || "error" in m) throw new Error(`${method}: ${m ? m.error : "no answer"}`);
  return m.result;
}
/** The test agent's turn: its last tool card, once finished. */
async function turn(c, tid, text) {
  const before = (await call(c, "threads.get", { id: tid })).messages.length;
  const mark = c.events.length;
  await call(c, "threads.send", { id: tid, text });
  await until(60, () => c.events.slice(mark).some((e) => e.event === "turn.ended" && e.threadId === tid));
  let meta = {};
  for (let i = 0; i < 200; i++) {
    const card = (await call(c, "threads.get", { id: tid })).messages.slice(before).filter((m) => m.role === "tool").pop();
    meta = card?.meta ?? {};
    if (meta.status === "done" || meta.status === "failed") break;
    await wait(100);
  }
  return { tool: meta.tool, status: meta.status, output: String(meta.output ?? "") };
}
async function stopCore(c) {
  c.p.stdin.end();
  await until(15, () => c.p.exitCode !== null || c.p.signalCode !== null);
}

try {
  // 1. A made-up reminder, a minute ahead.
  const t0 = Date.now();
  setClock(t0);
  let c = startCore();
  ok(await until(20, () => c.events.some((e) => e.event === "ready")), "the core started");
  const chat = (await call(c, "threads.create", { agent: "echo", cwd: os.tmpdir() })).id;
  const set = await turn(c, chat, `nudge ${JSON.stringify({ text: TEXT, in_minutes: 1 })}`);
  const id = Number(set.output.match(/\(Reminder (\d+):/)?.[1]);
  ok(set.tool === "set_quick_reminder" && set.status === "done" && set.output.startsWith("Set for ") && id > 0, `set a minute ahead (${set.status}: ${set.output.slice(0, 160)})`);
  await stopCore(c);
  const coreLogs = [c.log];
  const due = t0 + 60_000;

  // 2. The app, with the clock 20 s before it; then past it.
  setClock(due - 20_000);
  const lines = [];
  const args = [root];
  if (process.platform === "linux") args.push("--no-sandbox");
  appProc = spawn(electron, args, { cwd: root, env: { ...env, DUNEBOT_SELFCHECK: "1", DUNEBOT_LIVE_REMINDER: "1", DUNEBOT_CORE: coreBin }, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [appProc.stdout, appProc.stderr])
    createInterface({ input: s }).on("line", (l) => {
      lines.push(l);
      console.log(`  app: ${l}`);
    });
  const has = (re) => lines.filter((l) => re.test(l));
  ok(await until(60, () => has(/live reminder check: (ready|no core)/).length > 0) && has(/live reminder check: ready/).length === 1, "the app started, with its core and no windows");
  await wait(1500); // several of the core's looks (every 200 ms)
  ok(has(/reminder shown/).length === 0, "nothing shown before its time");
  setClock(due + 1_000);
  ok(await until(20, () => has(/reminder shown/).length > 0), "at its time the core hands it to the app");
  await until(10, () => has(/reminder notification: the system says/).length > 0);
  await wait(3000); // many more looks: it mustn't come again
  const shown = has(/reminder shown/);
  ok(shown.length === 1 && shown[0].endsWith(`reminder shown: ${TEXT.length} characters`), `exactly once, on time (not missed), only its length logged (${shown.join(" | ")})`);
  const how = has(/reminder notification: /).map((l) => l.slice(l.indexOf("reminder notification: ") + 23));
  ok(how.includes("called"), `the app's notify() called the system's notification (${how.join("; ")})`);
  ok(!how.some((h) => h.startsWith("threw") || h.startsWith("not shown")), "the call didn't throw, and notifications are supported here");
  console.log(`  what the system answered (not judged): ${how.filter((h) => h.startsWith("the system says")).join("; ") || "nothing"}`);
  stopApp();
  ok(await until(20, () => appProc.exitCode !== null || appProc.signalCode !== null), "the app stopped");
  await wait(1500); // its core ends when its input closes

  // 3. The core again, an hour later: not shown again, and the database has it shown, on time.
  setClock(due + 3_600_000);
  c = startCore();
  ok(await until(20, () => c.events.some((e) => e.event === "ready")), "the core started again");
  await wait(2000);
  ok(!c.events.some((e) => e.event === "reminder.due"), "a restart doesn't show it again");
  const list = await turn(c, chat, "nudges");
  const line = list.output.split("\n").find((l) => l.startsWith(`- ${id}: `)) ?? "";
  ok(
    list.output.includes("No quick reminders are waiting.") && list.output.includes("Shown in the last day:") && line.endsWith(`: ${TEXT}`) && !line.includes("missed"),
    `the database has it shown, on time, and nothing waiting (${list.output.replace(/\n/g, " | ").slice(0, 240)})`,
  );
  await stopCore(c);
  coreLogs.push(c.log);
  ok(![...coreLogs, ...lines].some((l) => l.includes(TEXT)), "no log has its words");
} catch (e) {
  ok(false, `stopped: ${e.message}`);
} finally {
  stopApp();
}
try {
  fs.rmSync(data, { recursive: true, force: true });
} catch {}
console.log(failed ? `check_reminders_live: ${failed} failed` : "check_reminders_live: all passed");
process.exit(failed ? 1 : 0);
