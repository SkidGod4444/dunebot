// Every macOS check in one run, before a Mac release: what CI's Mac job runs, the checks CI skips,
// and the packaged app. Each suite's output goes to its own log; a table at the end says what passed.
//
//   node scripts/test_mac.mjs                 standin, windows and packaged (nothing of yours is touched)
//   node scripts/test_mac.mjs --groups standin,windows
//   node scripts/test_mac.mjs --only core-unit,notes
//   node scripts/test_mac.mjs --skip-build    (core, addon and pages already built)
//
// Groups:
//   standin   made-up data and stand-ins (osascript, shortcuts, the app, the clipboard, the addon)
//   windows   hidden test windows: replies in real windows, early messages, every page drawn + audit
//   packaged  the app packaged here WITHOUT codemax (HOPE_PACKAGE_CODEMAX=0), its self-check, its pages
//   live      this Mac's keychain: a made-up key locked and unlocked as the app does (macOS may
//             ask). Only when you choose it. The real mouse, keyboard, clipboard and notification
//             checks (check_input_live, check_dictation_keys_live, check_clipboard_live,
//             check_reminders_live) run on CI's machines only and exit at once on a Mac, by design:
//             nobody's own screen or clipboard is used, so they aren't listed here.
//   agent     real agent turns through your coding agent (HOPE_CODEMAX, your account; made-up
//             folders and screens). Only when you choose it.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { refuseOldSettings } from "../electron/old-app.mjs";

refuseOldSettings(); // DUNEBOT_… settings from before the rename would be skipped without a word

if (process.platform !== "darwin") {
  console.error("test_mac: this runs the Mac's checks; on another system use CI's steps.");
  process.exit(2);
}
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? null : process.argv[i + 1];
};
const groups = new Set((arg("--groups") ?? "standin,windows,packaged").split(","));
const only = arg("--only") ? new Set(arg("--only").split(",")) : null;
const logs = fs.mkdtempSync(path.join(os.tmpdir(), "hope-test-mac-"));
const tmp = (name) => fs.mkdtempSync(path.join(logs, `${name}-`));
const core = path.join(root, "core", "target", "debug", "hope-core");
const py = (script, ...rest) => ["python3", "-I", `scripts/${script}`, core, tmp(script.replace(/\.py$/, "")), ...rest];
const arch = process.arch;
const packagedApp = path.join(root, "out", `Hope-darwin-${arch}`, "Hope.app", "Contents", "MacOS", "Hope");

/** [name, group, command, timeout s, extra env] */
const SUITES = [
  ["core-unit", "standin", ["cargo", "test", "--manifest-path", "core/Cargo.toml"], 900],
  ["native-unit", "standin", ["cargo", "test", "--manifest-path", "native/Cargo.toml", "--lib"], 900],
  ["smoke", "standin", py("core_smoke.py"), 300],
  ["location", "standin", py("core_location_turn.py"), 300],
  ["point", "standin", py("core_point_turn.py"), 300],
  ["reminders", "standin", py("core_reminders_turn.py"), 300],
  ["documents", "standin", py("core_documents_turn.py"), 300],
  ["clipboard-core", "standin", py("core_clipboard_turn.py"), 300],
  ["microsoft", "standin", py("core_microsoft_turn.py"), 300],
  ["selection-core", "standin", py("core_selection_turn.py"), 300],
  ["doccmd", "standin", py("core_doccmd_turn.py"), 300],
  ["notes", "standin", py("core_notes_turn.py"), 300],
  ["mail", "standin", py("core_mail_turn.py"), 300],
  ["calendar", "standin", py("core_calendar_turn.py"), 300],
  ["messages", "standin", py("core_messages_turn.py"), 300],
  ["shortcuts", "standin", py("core_shortcuts_turn.py"), 300],
  ["browser", "standin", py("core_browser_turn.py"), 300],
  ["quit", "standin", py("core_quit_turn.py"), 120],
  // The API agent (own key) with stand-ins for Anthropic's and OpenAI's APIs: the bundled agent first.
  ["api-agent", "standin", ["sh", "-c", `bun run agent-host >/dev/null && python3 -I scripts/core_api_agent_turn.py "${core}" dist/agent-host/host.mjs "${tmp("core_api_agent_turn")}"`], 300],
  // Every chat history file the core checks above wrote compiles as MDX (escaping).
  ["history-mdx", "standin", ["sh", "-c", `n=0; for d in $(find "${logs}" -type d -name history); do node scripts/check_mdx.mjs "$d" || exit 1; n=$((n+1)); done; echo "$n history folders"; [ $n -gt 0 ]`], 300],
  ["types", "standin", ["bunx", "tsc", "--noEmit", "-p", "."], 300],
  ["pages-build", "standin", ["bunx", "vite", "build"], 300],
  ["updates", "standin", ["node", "scripts/check_updates.mjs"], 120],
  ["old-app", "standin", ["node", "scripts/check_old_app.mjs"], 60],
  ["dock", "standin", ["node", "scripts/check_dock.mjs"], 120],
  ["bar-window", "standin", ["node", "scripts/check_bar_window.mjs"], 60],
  ["setup-needed", "standin", ["node", "scripts/check_setup_needed.mjs"], 60],
  ["core-process", "standin", ["node", "scripts/check_core_process.mjs"], 60],
  ["follow", "standin", ["node", "scripts/check_follow.mjs"], 120],
  ["input-steps", "standin", ["node", "scripts/check_input.mjs"], 120],
  ["clipboard-app", "standin", ["node", "scripts/check_clipboard.mjs"], 120],
  ["selection-app", "standin", ["node", "scripts/check_selection.mjs"], 120],
  ["pointer", "standin", ["node", "scripts/check_pointer.mjs"], 120],
  ["dictation", "standin", ["node", "scripts/check_dictation.mjs"], 180],
  ["dictation-press", "standin", ["node", "scripts/check_dictation_press.mjs"], 180],
  ["voice-start", "standin", ["node", "scripts/check_voice_start.mjs"], 120],
  ["location-nokey", "standin", ["node", "scripts/check_location.mjs", "--status", "nokey"], 120],
  ["reply", "standin", ["bun", "scripts/check_reply.tsx"], 180],
  ["speech", "standin", ["bun", "scripts/check_speech.ts"], 120],
  ["speech-sarvam", "standin", ["bun", "scripts/check_speech_sarvam.ts"], 120],
  ["steps", "standin", ["bun", "scripts/check_steps.ts"], 120],
  ["store-events", "standin", ["bun", "scripts/check_store_events.ts"], 120],
  ["bar-chat", "standin", ["bun", "scripts/check_bar_chat.ts"], 120],
  ["crew", "standin", ["bun", "scripts/check_crew.ts"], 120],
  ["mascot", "standin", ["bun", "scripts/check_mascot.ts"], 120],
  ["crew-window", "standin", ["node", "scripts/check_crew_window.mjs"], 60],
  ["early-messages", "windows", ["node", "scripts/check_early_messages.mjs"], 180],
  ["reply-windows", "windows", ["bun", "scripts/check_reply_live.ts"], 300],
  ["snapshots", "windows", ["node", "scripts/snapshots.mjs", path.join(logs, "snapshots")], 1500, { HOPE_SNAPSHOT_AUDIT: "1" }],
  ["audit", "windows", ["node", "scripts/audit.mjs", path.join(logs, "snapshots"), "--max", "cursor=0,name=0,keyboard=0,focus=0,contrast=0,clipped=0,offWindow=0"], 120],
  // Signed as a release is (the Developer ID in git config hope.signIdentity, if this Mac has one), not notarized.
  ["package", "packaged", ["bun", "run", "package"], 1800, { HOPE_PACKAGE_CODEMAX: "0" }],
  ["selfcheck", "packaged", [packagedApp], 180, { HOPE_SELFCHECK: "1" }],
  ["snapshots-packaged", "packaged", ["node", "scripts/snapshots.mjs", path.join(logs, "packaged")], 1500, { HOPE_SNAPSHOT_APP: packagedApp }],
  ["same-pages", "packaged", ["python3", "scripts/compare_snapshots.py", path.join(logs, "snapshots"), "darwin", path.join(logs, "packaged"), "darwin", "6"], 120],
  ["keychain", "live", ["node", "scripts/check_keychain.mjs"], 120],
  ["agent-real", "agent", py("core_real_turn.py", "claude"), 900],
  ["agent-look", "agent", py("core_look_turn.py", "claude", "1"), 900],
  ["agent-screen", "agent", py("core_screen_turn.py", "claude", "1"), 900],
];

function build() {
  for (const [what, cmd] of [
    ["core", ["cargo", "build", "--manifest-path", "core/Cargo.toml"]],
    ["addon", ["node", "scripts/native.mjs"]],
  ]) {
    process.stdout.write(`build ${what}… `);
    const r = spawnSync(cmd[0], cmd.slice(1), { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    fs.writeFileSync(path.join(logs, `build-${what}.log`), (r.stdout ?? "") + (r.stderr ?? ""));
    console.log(r.status === 0 ? "ok" : "FAILED");
    if (r.status !== 0) process.exit(1);
  }
}

function run([name, , cmd, secs, env = {}]) {
  return new Promise((resolve) => {
    const log = path.join(logs, `${name}.log`);
    const out = fs.openSync(log, "w");
    const started = Date.now();
    const child = spawn(cmd[0], cmd.slice(1), { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", out, out] });
    const timer = setTimeout(() => child.kill("SIGKILL"), secs * 1000);
    const done = (code, signal) => {
      clearTimeout(timer);
      fs.closeSync(out);
      resolve({ name, ok: code === 0, code: signal === "SIGKILL" ? `timed out (${secs} s)` : code ?? signal, secs: (Date.now() - started) / 1000, log });
    };
    child.on("exit", done);
    child.on("error", (e) => {
      fs.appendFileSync(log, `\ncouldn't start: ${e.message}\n`);
      done(127, null);
    });
  });
}

const chosen = SUITES.filter(([name, group]) => (only ? only.has(name) : groups.has(group)));
console.log(`test_mac: ${chosen.length} suites (${[...(only ?? groups)].join(", ")}); logs in ${logs}`);
if (!process.argv.includes("--skip-build")) build();
const results = [];
for (const suite of chosen) {
  process.stdout.write(`${suite[0].padEnd(22)} `);
  const r = await run(suite);
  results.push(r);
  console.log(`${r.ok ? "PASS" : "FAIL"} ${r.secs.toFixed(0).padStart(5)} s${r.ok ? "" : `  (${r.code})`}`);
  if (!r.ok) {
    const tail = fs.readFileSync(r.log, "utf8").trimEnd().split("\n").slice(-12);
    for (const l of tail) console.log(`    ${l.slice(0, 200)}`);
  }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} suites passed${failed.length ? `; failed: ${failed.map((r) => r.name).join(", ")}` : ""}. Logs: ${logs}`);
process.exit(failed.length ? 1 : 0);
