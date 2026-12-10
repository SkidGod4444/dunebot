// Draws Hope's bar, the answer beside the pointer, setup and history windows hidden (never a screen capture) in light and dark,
// on whatever system runs it, and saves each as <os>-<view>-<theme>.png plus a .json of where its
// parts are and how they're drawn. It also checks the bar opens bottom centre and grows upward.
//
//   node scripts/snapshots.mjs <out folder> [darwin|win32|linux]
//
// The optional system draws that system's version of the pages (for checking them on a Mac).
// On Linux, run it under a display: xvfb-run -a node scripts/snapshots.mjs out
// Compare two systems' results with: python3 scripts/compare_snapshots.py <a> <a-os> <b> <b-os>
// A packaged build instead of the source: HOPE_SNAPSHOT_APP=<its executable> (it uses its own core).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pointerRun } from "./check_pointer.mjs";
import { refuseOldSettings } from "../electron/old-app.mjs";

refuseOldSettings(); // DUNEBOT_… settings from before the rename would be skipped without a word

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.resolve(process.argv[2] ?? "snapshots");
const as = process.argv[3] ?? "";
const tag = as || process.platform;
const packaged = process.env.HOPE_SNAPSHOT_APP;
const core = path.join(root, "core", "target", "debug", process.platform === "win32" ? "hope-core.exe" : "hope-core");
const electron = path.join(root, "node_modules", "electron", "cli.js");
if (!packaged && !fs.existsSync(core)) throw new Error(`build the core first (bun run core): ${core}`);
fs.mkdirSync(out, { recursive: true });

const SHOTS = [
  ["bar", "bar", { HOPE_SNAPSHOT_PLACE: "1" }],
  ["caption", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption.js") }],
  ["caption-markdown", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-markdown.js") }],
  ["caption-hover", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-hover.js") }],
  ["caption-long-code", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-long-code.js") }],
  // A long answer on its newest lines: the lines above fade under the card's top edge.
  ["caption-long-answer", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-long-answer.js") }],
  ["caption-approval-long", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-approval-long.js") }],
  ["caption-approval-all", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-approval-all.js") }],
  ["caption-approval", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-approval.js") }],
  // The answer card following a scripted pointer, then holding still while a card waits for an OK.
  ["caption-follow", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-follow.js"), HOPE_SNAPSHOT_FOLLOW: "1" }],
  ["caption-grab", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-grab.js"), HOPE_SNAPSHOT_FOLLOW: "grab" }],
  // Sarvam's MP3s play on the built page (blob: audio allowed by its CSP).
  ["caption-sarvam", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-sarvam.js") }],
  // Sarvam's streamed audio plays through the page's AudioContext as it arrives.
  ["caption-stream", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-stream.js") }],
  ["caption-next", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-next.js") }],
  ["caption-approval-next", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-approval-next.js") }],
  ["caption-first-line", "caption", { HOPE_SNAPSHOT_WAIT: "100", HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-first-line.js") }],
  ["caption-held-read", "caption", { HOPE_SNAPSHOT_WAIT: "100", HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-held-read.js") }],
  // The first question of a new chat, spoken from the bar, is read aloud.
  ["caption-voice-ask", "caption", { HOPE_SNAPSHOT_WAIT: "100", HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-voice-ask.js") }],
  // A card closing just as a new one opens leaves the new one open and read aloud (main and the page).
  // (FOLLOW "show": the scripted pointer and main's show hook only; the follow checks are caption-follow's.)
  ["caption-reopen", "caption", { HOPE_SNAPSHOT_FOLLOW: "show", HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-reopen.js") }],
  // The test agent clicks, scrolls, drags, types and presses keys; the app logs it (stand-ins, no real input).
  ["caption-click", "caption", {
    HOPE_SCREEN_STUB: path.join(root, "electron", "assets", "icon.png"),
    HOPE_INPUT_STUB: "1",
    HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-click.js"),
  }],
  // Teaching: the test agent points at a tab in a stand-in picture, looks again, then clicks under the
  // highlight (stand-ins); the click must not be refused as Hope's own window (check_pointer.mjs).
  ["pointer", "pointer", {
    HOPE_SCREEN_STUB: path.join(root, "electron", "assets", "icon.png"),
    HOPE_INPUT_STUB: "1",
    HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "pointer.js"),
  }],
  // Dictation: words as if just said (no microphone) typed through the app's stand-in keyboard; then
  // with Hope's own window holding the keyboard, nothing typed and the card says why.
  ["caption-dictation", "caption", { HOPE_INPUT_STUB: "1", HOPE_DICTATION_TEST: "1", HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-dictation.js") }],
  ["caption-dictation-refused", "caption", {
    HOPE_INPUT_STUB: "1",
    HOPE_DICTATION_TEST: "1",
    HOPE_SNAPSHOT_KEYBOARD: "ours",
    HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "caption-dictation.js"),
  }],
  ["bar-held", "bar", { HOPE_SNAPSHOT_HELD: "1", HOPE_SNAPSHOT_WAIT: "100", HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "bar-held.js") }],
  // Your agents on the screen's edge: every state, the pointer over the one waiting for an OK.
  ["crew", "crew", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "crew.js") }],
  ["setup", "setup", {}],
  ["main", "main", {}],
  ["chat", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "chat.js") }],
  ["chat-fix", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "fixes-chat.js") }],
  ["chat-markdown", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "markdown.js") }],
  ["fixes", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "fixes-page.js") }],
  ["schedules", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "schedules.js") }],
  // A delete asks first (here on a switched-off schedule), and a draft stays with its chat.
  ["schedules-delete", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "schedules-delete.js") }],
  ["toast-focus", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "toast-focus.js") }],
  ["chat-draft", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "chat-draft.js") }],
  // Activity in plain words (a file change you allowed, a schedule and a bot added).
  ["activity", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "activity.js") }],
  ["permissions", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions.js") }],
  // Cards for long text: a note of several lines, then one long line, each whole in the card's box (a
  // stand-in osascript, a script with #!, so not on Windows).
  ...(process.platform === "win32" ? [] : [["approval-long", "main", {
    HOPE_OSASCRIPT: path.join(root, "scripts", "osascript_standin.py"),
    HOPE_NOTES_LOG: path.join(os.tmpdir(), "hope-snap-notes.jsonl"),
    HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "approval-long.js"),
  }]]),
  // A Shortcuts run's card: its two-line input whole in the box, and no "for this chat" (a stand-in
  // shortcuts command, a script with #!, so not on Windows).
  ...(process.platform === "win32" ? [] : [["approval-shortcut", "main", {
    HOPE_SHORTCUTS: path.join(root, "scripts", "shortcuts_standin.py"),
    HOPE_SHORTCUTS_LOG: path.join(os.tmpdir(), "hope-snap-shortcuts.jsonl"),
    HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "approval-shortcut.js"),
  }]]),
  // Settings (bottom of the sidebar, or ⌘,): the look, keys, voice and updates; Permissions keeps every safety control.
  ["settings", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "settings.js") }],
  ["permissions-voice", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-voice.js") }],
  // Settings › Look: the other theme picked; the window's colours follow (drawn in the one picked).
  ["permissions-theme", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-theme.js") }],
  // Settings › Keys: the dictation key picker, "Ctrl twice" picked (for keyboards with no right-hand key).
  ["settings-dictation-key", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "settings-dictation-key.js"), HOPE_SNAPSHOT_APPLE_DICTATION: "1" }],
  // Settings › Account with Hope's server (made-up answers, no server): nothing bought, credits, a refused card, out of reach.
  ["account-start", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "account.js"), HOPE_SNAPSHOT_ACCOUNT: "{\"known\": {\"access\": {\"ownAgent\": false, \"hopeAI\": false, \"voice\": false, \"selected\": null, \"topUp\": \"none\"}}, \"account\": {\"signedIn\": true, \"access\": {\"ownAgent\": false, \"hopeAI\": false, \"voice\": false, \"selected\": null, \"topUp\": \"none\"}, \"credits\": null, \"prices\": {\"currency\": \"USD\", \"taxOnTop\": true, \"start\": {\"cents\": 2000, \"credits\": 25}, \"topUp\": {\"cents\": 1000, \"credits\": 10}, \"ownAgent\": {\"cents\": 599, \"every\": \"month\"}}, \"ownAgent\": {\"status\": null, \"access\": false, \"paidThrough\": null, \"renews\": false}}}" }],
  ["account-credits", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "account.js"), HOPE_SNAPSHOT_ACCOUNT: "{\"known\": {\"access\": {\"ownAgent\": true, \"hopeAI\": true, \"voice\": true, \"selected\": \"hope_ai\", \"topUp\": \"none\"}}, \"account\": {\"signedIn\": true, \"access\": {\"ownAgent\": true, \"hopeAI\": true, \"voice\": true, \"selected\": \"hope_ai\", \"topUp\": \"none\"}, \"credits\": {\"available\": 12.5}, \"prices\": {\"currency\": \"USD\", \"taxOnTop\": true, \"start\": {\"cents\": 2000, \"credits\": 25}, \"topUp\": {\"cents\": 1000, \"credits\": 10}, \"ownAgent\": {\"cents\": 599, \"every\": \"month\"}}, \"ownAgent\": {\"status\": null, \"access\": false, \"paidThrough\": null, \"renews\": false}}}" }],
  ["account-card", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "account.js"), HOPE_SNAPSHOT_ACCOUNT: "{\"known\": {\"access\": {\"ownAgent\": true, \"hopeAI\": false, \"voice\": false, \"selected\": null, \"topUp\": \"card_failed\"}}, \"account\": {\"signedIn\": true, \"access\": {\"ownAgent\": true, \"hopeAI\": false, \"voice\": false, \"selected\": null, \"topUp\": \"card_failed\"}, \"credits\": {\"available\": 0}, \"prices\": {\"currency\": \"USD\", \"taxOnTop\": true, \"start\": {\"cents\": 2000, \"credits\": 25}, \"topUp\": {\"cents\": 1000, \"credits\": 10}, \"ownAgent\": {\"cents\": 599, \"every\": \"month\"}}, \"ownAgent\": {\"status\": \"active\", \"access\": true, \"paidThrough\": \"2027-01-09T00:00:00.000Z\", \"renews\": true}}}" }],
  ["account-unreachable", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "account.js"), HOPE_SNAPSHOT_ACCOUNT: "{\"known\": {\"reason\": \"unreachable\"}, \"account\": {\"unreachable\": true}}" }],
  // A start the Hope account refused: the card in the main window, the line in the bar.
  ["refusal", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "refusal.js") }],
  ["bar-refusal", "bar", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "refusal.js") }],
  // Settings › Updates: the new-version check turned off and on, and the line once a newer version is known.
  ["settings-updates", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "settings-updates.js") }],
  // Permissions › Bots (three bots, one open in the editor), and the bar's picker with them in it.
  ["bots", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "bots.js") }],
  ["bar-bots", "bar", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "bar-bots.js") }],
  // New bot: all 15 actions in two groups; it starts with this computer's, none of your accounts'.
  ["bots-new", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "bots-new.js") }],
  // Permissions › Phone (the Telegram bot): no token; then drawn with a pairing code, and paired.
  ["permissions-phone", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-phone.js") }],
  ["permissions-phone-code", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-phone-code.js") }],
  ["permissions-phone-paired", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-phone-paired.js") }],
  ["permissions-connectors", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-connectors.js") }],
  // Microsoft 365's form: not set up yet (no Microsoft app built in), the client ID of the user's own
  // app registration and its redirect URI, no secret box (a public client), and the Beta mark.
  ["permissions-microsoft", "main", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "permissions-microsoft.js") }],
  // The log kept in a file (a test folder per run): the app's lines and the core's, all of them.
  ["log-file", "caption", { HOPE_SNAPSHOT_SCRIPT: path.join(root, "scripts", "snap", "log-file.js") }],
];
const problems = [];
// The New bot editor's chips, a Mac's page (the Mac's own apps: reading in the first group, changes
// with the accounts); other systems' pages have 15 and 7.
const BOT_PILLS_MAC = "23,11";
const MAC_ONLY = ["notes-read", "notes-write", "mail-read", "mail-draft", "messages-read", "apple-calendar-read", "apple-calendar-write", "reminders-read", "reminders-write", "shortcuts-read", "shortcuts-run", "browser-read"];
// The core's default for a new bot, as the page sees it: a Mac drawing another system's page has a
// core that offers the Mac's apps, which that page doesn't show.
const botCore = (res) => (res.coreDefault ?? []).filter((k) => res.platform === "darwin" || !MAC_ONLY.includes(k));
// HOPE_SNAPSHOT_ONLY=caption,caption-stream: just those views.
const only = process.env.HOPE_SNAPSHOT_ONLY?.split(",").map((s) => s.trim()).filter(Boolean);

for (const theme of ["light", "dark"])
  for (const [name, view, extra] of SHOTS) {
    if (only?.length && !only.includes(name)) continue;
    const file = path.join(out, `${tag}-${name}-${theme}.png`);
    fs.rmSync(file, { force: true });
    const env = {
      ...process.env,
      HOPE_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "hope-snap-")),
      HOPE_APPROVAL_MIN_MS: "0",
      ...(packaged ? {} : { HOPE_CORE: core }),
      HOPE_SNAPSHOT: file,
      HOPE_SNAPSHOT_STILL: "1",
      HOPE_SNAPSHOT_VIEW: view,
      HOPE_SNAPSHOT_THEME: theme,
      // Times on the pages read the same on every system (the digits are tabular).
      TZ: "UTC",
      // Glass can't be captured; every system is drawn on the plain card so they can be compared.
      HOPE_SNAPSHOT_MATERIAL: "none",
      // The same agents everywhere (the test agent only), found at once.
      HOPE_CODEMAX: path.join(root, "no-codemax-for-snapshots"),
      ...(as ? { HOPE_SNAPSHOT_PLATFORM: as } : {}),
      ...extra,
      ...(name === "log-file" ? { HOPE_LOG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "hope-log-")) } : {}),
    };
    const args = packaged ? [] : [electron, "."];
    if (process.platform === "linux") args.push("--no-sandbox"); // containers and CI have no setuid sandbox
    const r = spawnSync(packaged ?? process.execPath, args, { cwd: root, env, encoding: "utf8", timeout: 90_000 });
    const log = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    const problemsBefore = problems.length;
    if (!fs.existsSync(file)) {
      problems.push(`${name} ${theme}: no picture (exit ${r.status ?? r.signal})\n${log.slice(-1500)}`);
      continue;
    }
    let note = "";
    if (log.includes("never held still")) note += " (never held still: taken after 15 s anyway)";
    if (extra.HOPE_SNAPSHOT_PLACE) {
      // "bar placed: card 596x60 at 378,794; gap below 24, left 378, right 378"
      const seen = [...log.matchAll(/bar (placed|resized): card (\d+)x(\d+) at -?\d+,-?\d+; gap below (-?\d+), left (-?\d+), right (-?\d+)/g)];
      for (const what of ["placed", "resized"]) {
        const m = seen.find((s) => s[1] === what);
        if (!m) {
          problems.push(`${name} ${theme}: no "bar ${what}" line in the log`);
          continue;
        }
        const [, , w, h, below, left, right] = m.map(Number);
        if (below !== 24) problems.push(`${name} ${theme}: bar ${what} ${below}px above the bottom, want 24`);
        if (Math.abs(left - right) > 1) problems.push(`${name} ${theme}: bar ${what} off centre (left ${left}, right ${right})`);
        note += ` ${what} ${w}x${h}`;
      }
    }
    if (name === "caption-sarvam") {
      // "speech: 2 queued, 2 started, 2 ended, …; sarvam read 2, 0 to the system voice"
      const m = log.match(/speech: .*sarvam read (\d+), (\d+) to the system voice/);
      if (!m) problems.push(`${name} ${theme}: no "speech:" line in the log`);
      else if (m[1] !== "2" || m[2] !== "0") problems.push(`${name} ${theme}: Sarvam read ${m[1]}, ${m[2]} went to the system voice (blob audio blocked?)`);
      else note += " sarvam played 2 of 2";
    }
    if (name === "caption-voice-ask") {
      // A new chat's first answer: read aloud (a "speech:" line with sentences streamed).
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      if (!/speech: .*streamed [1-9]/.test(log)) problems.push(`${name} ${theme}: a new chat's first answer wasn't read aloud (${JSON.stringify(res)})\n${log.split("\n").filter((l) => /speech|caption|turn/.test(l)).slice(-6).join("\n")}`);
      else note += " read aloud";
    }
    if (name === "caption-reopen") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const lines = `\n${log.split("\n").filter((l) => /speech|caption|turn/.test(l)).slice(-8).join("\n")}`;
      if (!res) problems.push(`${name} ${theme}: the script returned nothing`);
      else {
        const [x, y] = res.numbers ?? [];
        if (!(typeof x === "number" && y === x + 1)) problems.push(`${name} ${theme}: main's cards weren't numbered one after another (${JSON.stringify(res.numbers)})`);
        if (!/caption: an older card's close ignored/.test(log)) problems.push(`${name} ${theme}: main let an older card's close hide the newer card${lines}`);
        if (!res.caught) problems.push(`${name} ${theme}: the fading card's close timer was never set`);
        if (!res.open) problems.push(`${name} ${theme}: the old card's close took the new card with it (${JSON.stringify(res)})`);
        if (!res.read || !/speech: .*streamed [1-9]/.test(log)) problems.push(`${name} ${theme}: the new card's answer wasn't read aloud (${JSON.stringify(res)})${lines}`);
        if (problems.length === problemsBefore) note += " old close ignored, new card read aloud";
      }
    }
    if (name === "caption-click") {
      // The picture is 512 px of the display under the pointer: (10, 20) in it is a point on that display.
      const want = [
        /input: stand-in click ×1 at -?\d+,-?\d+/,
        /input: stand-in scroll 0,-1 ×6 at -?\d+,-?\d+/,
        /input: stand-in drag -?\d+,-?\d+ → -?\d+,-?\d+/,
        /input: stand-in typing, 11 characters/,
        /input: stand-in keys ctrl\+t ×2/,
      ];
      const missing = want.filter((re) => !re.test(log));
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      if (missing.length) problems.push(`${name} ${theme}: the app didn't take ${missing.map(String).join(", ")}; steps ${JSON.stringify(res)}\n${log.split("\n").filter((l) => /input|screen|turn/.test(l)).slice(-10).join("\n")}`);
      else note += " clicked, scrolled, dragged, typed and pressed keys (stand-ins)";
    }
    if (name === "pointer") {
      const run = pointerRun(log);
      for (const p of run.problems) problems.push(`${name} ${theme}: ${p}\n${log.split("\n").filter((l) => /pointer|input|screen|turn/.test(l)).slice(-10).join("\n")}`);
      note += run.note;
    }
    if (name.startsWith("caption-dictation")) {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const states = (res?.states ?? []).map((s) => s.state).join(",");
      const typed = /input: stand-in typing, 15 characters/.test(log);
      const why = [];
      if (!res?.listening) why.push("the card never said Listening…");
      if (name === "caption-dictation") {
        if (!typed) why.push("the app never typed (stand-in) the 15 characters");
        if (states !== "typing,typed") why.push(`the card was told ${states || "nothing"}`);
        if (!/dictation typed, 15 characters/.test(log)) why.push("no \"dictation typed\" line in the log");
      } else {
        if (typed) why.push("it typed, though Hope's own window had the keyboard");
        if (!/input: type: Hope's own window has the keyboard/.test(log)) why.push("typeText's refusal isn't in the log");
        if (states !== "typing,refused") why.push(`the card was told ${states || "nothing"}`);
        if (!/own windows/.test(res?.note ?? "")) why.push(`the card showed "${res?.note ?? ""}"`);
      }
      if (/Hello from Hope/.test(log)) why.push("the words are in the log");
      if (why.length) problems.push(`${name} ${theme}: ${why.join("; ")} (${JSON.stringify(res)})\n${log.split("\n").filter((l) => /dictation|input/.test(l)).slice(-8).join("\n")}`);
      else note += name === "caption-dictation" ? ` typed (stand-in)${res.typingShown ? ", \"Typing…\" shown" : ""}` : " refused, the card said why";
    }
    if (name === "bots" || name === "bar-bots") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const good =
        name === "bots"
          ? res?.rows?.join() === "Researcher,Writer" && res.editor && res.editing === "Ops" && res.pressed?.join() === "Run commands,Read files" && res.handCursor
          : res?.groups?.join() === "Bots" && res.options?.join() === "Researcher,Writer,Ops" && res.picked && /Wr\s*Writer/.test(res.label ?? "") && res.handCursor;
      if (!good) problems.push(`${name} ${theme}: ${JSON.stringify(res)}`);
      else note += name === "bots" ? " three bots, Ops in the editor, hand cursor on every button" : " bots in the picker, Writer picked";
    }
    if (name === "activity") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const has = (what, decided) => res?.rows?.some(([w, d]) => w === what && d === decided);
      const good = has("File change", "You allowed it") && has("Schedule", "Added") && has("Bot", "Added") && !res.rows.some(([w]) => /^[a-z]+(-[a-z]+)+$/.test(w ?? ""));
      if (!good) problems.push(`${name} ${theme}: ${JSON.stringify(res)}`);
      else note += " plain words: File change · You allowed it, Schedule · Added, Bot · Added";
    }
    if (name === "bots-new" || name === "schedules-delete" || name === "chat-draft") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const accounts = ["slack-write", "gmail-write", "notion-write", "calendar-write", "x-post", "outlook-mail-write", "outlook-calendar-write"];
      const good =
        name === "bots-new"
          ? res?.groups?.join() === "What it may do,Changes in your accounts (sending, posting, editing)" &&
            res.pills?.join() === (res.platform === "darwin" ? BOT_PILLS_MAC : "15,7") &&
            res.on?.[0]?.length === botCore(res).length &&
            res.on?.[1]?.length === 0 &&
            !res.coreDefault.some((k) => accounts.includes(k)) &&
            res.summary?.some((s) => /No account changes(, Messages or running Shortcuts)?; the rest Permissions allows$/.test(s)) &&
            res.summary?.some((s) => /^Runs on Claude \(your API key\) · Haiku 5\.5 · /.test(s)) &&
            res.model?.value === "claude-haiku-5-5" &&
            res.model?.options?.join() === "On Sonnet 5.5,On Haiku 5.5" &&
            res.newBotModel === false
          : name === "schedules-delete"
            ? res?.dialog === "Delete this schedule?" && /won't run again/.test(res.text ?? "") && res.focused === "Cancel" && res.faded === 0 && res.rows === 5 && res.left === 5 && res.inView === true
            : res?.started === true &&
              res.answered === true &&
              res.chats === true &&
              res.inOther === "" &&
              res.back === "Half a thought for the first chat" &&
              /First chat/.test(res.open ?? "") &&
              !/Second chat/.test(res.open ?? "") &&
              res.rows?.join() === "Second chat,First chat"; // newest on top, the order every run draws
      if (!good) problems.push(`${name} ${theme}: ${JSON.stringify(res)}`);
      else
        note +=
          name === "bots-new"
            ? ` ${res.pills[0] + res.pills[1]} actions in two groups, a new bot starts without account changes (here and in the core); a Claude API bot shows Haiku 5.5 and offers Sonnet 5.5 or Haiku 5.5`
            : name === "schedules-delete"
              ? " asks first, comes into view from the window's bottom, Cancel has the keyboard, not dimmed with the off row"
              : " the draft stays with its chat";
    }
    if (name === "caption-held-read") {
      // The held question goes only after the answer has been read: "speech:" (reading over) first.
      const read = log.search(/speech: .*streamed [1-9]/);
      const done = log.indexOf("card done with the answer");
      if (read < 0 || done < 0 || done < read) problems.push(`${name} ${theme}: reading over at ${read}, card done at ${done} (done must come after)\n${log.split("\n").filter((l) => /speech|card |turn/.test(l)).slice(-8).join("\n")}`);
      else note += " waited for the reading to end";
    }
    if (name === "settings") {
      // ⌘, opens Settings (look, keys, your own AI keys, voice, updates); every safety control stays on Permissions.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const want = "Look,Keys,AI,Voice,Updates";
      const ok =
        res?.byKey === "Settings" &&
        res.permissions.title === "Permissions" &&
        res.permissions.sections.join() === "Connectors,Phone,Bots,Off limits to file tools" &&
        !res.permissions.theme &&
        res.settings.title === "Settings" &&
        res.settings.sections.join() === want &&
        res.settings.active;
      if (!ok) problems.push(`${name} ${theme}: pages ${JSON.stringify(res)}`);
      else note += ` ⌘, opens it; Settings: ${want}; Permissions: actions, Connectors, Phone, Bots, off limits`;
    }
    if (name === "settings-dictation-key") {
      // Picking the second key saves it, and the row says what to do with it now. macOS (drawn with
      // Apple's Dictation on): the clash warning shows after ⌃ twice is picked, not before.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const mac = res?.platform === "darwin"; // the page drawn (snapshots may draw another system's)
      const want = mac ? ["Right ⌥,⌃ twice", "Hold Right ⌥ to type what you say", "⌃ twice", "Tap ⌃, then hold it to type what you say"] : ["Right Ctrl,Ctrl twice", "Hold Right Ctrl to type what you say", "Ctrl twice", "Tap Ctrl, then hold it to type what you say"];
      const ok =
        res?.found &&
        res.buttons?.join() === want[0] &&
        res.before === want[1] &&
        res.picked === want[2] &&
        res.after === want[3] &&
        res.pref === "ctrl-twice" &&
        res.warnedBefore === false &&
        (mac ? /Apple's Dictation is also turned on/.test(res.warning ?? "") : res.warning === null);
      if (!ok) problems.push(`${name} ${theme}: the dictation key picker didn't pick Ctrl twice (${JSON.stringify(res)})`);
      else note += ` dictation key: ${res.buttons.join(" / ")}; picked ${res.picked}${mac ? "; Apple Dictation warning shown" : ""}`;
    }
    if (name === "approval-long") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const ok = res?.lines?.box?.endsWith("\n\nShopping\n\nmilk\neggs\nbread") && res.lines.oneLine === 0 && res.one?.box?.endsWith(`\n\n${res.long}`) && res.one.oneLine === 0;
      if (!ok) problems.push(`${name} ${theme}: long text should show whole in the card's box (${JSON.stringify(res)})`);
      else note += " a note of several lines, then one long line: each whole in the box";
    }
    if (name === "approval-shortcut") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const ok = res?.found && res.box.startsWith('Shortcuts: run "Echo back" (folder "Tools")\n\nIts input:\nfirst line\nsecond line\n\n')
        && res.box.includes("can't see what this shortcut does") && res.buttons.includes("Allow once") && res.buttons.includes("Don't allow")
        && !res.buttons.some((b) => /chat/i.test(b)) && res.oneLine === 0;
      if (!ok) problems.push(`${name} ${theme}: the card should show the whole input in its box and offer no "for this chat" (${JSON.stringify(res)})`);
      else note += " the input whole in the box; Allow once and Don't allow only";
    }
    if (name === "permissions") {
      // The Mac's own apps' rows on a Mac only (a Mac drawing Windows' page has none).
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const mac = res?.platform === "darwin";
      const rows = ["notesRead", "notesWrite", "mailRead", "mailDraft", "messagesRead", "messagesExplained", "calendarRead", "calendarWrite", "remindersRead", "remindersWrite", "shortcutsRead", "shortcutsRun", "browserRead"];
      if (!res || rows.some((k) => res[k] !== mac)) problems.push(`${name} ${theme}: the Mac apps' rows (Notes, Mail, Messages, Calendar, Reminders, Shortcuts, browser) should be ${mac ? "shown" : "hidden"} (${JSON.stringify(res)})`);
      else note += mac ? " Notes, Mail, Messages, Calendar, Reminders, Shortcuts and browser rows shown" : " no Mac app rows";
      if (res?.selectionRead !== true) problems.push(`${name} ${theme}: the "Read what you've selected" row should show on every system`);
      else note += "; selected text row shown";
      const b = res?.beta;
      if (!b || JSON.stringify(b.want) !== JSON.stringify(b.got) || JSON.stringify(b.forced) !== JSON.stringify([...new Set([...b.want, "Read a file"])].sort()) || !b.note || b.after?.length !== b.got.length)
        problems.push(`${name} ${theme}: every beta row (and only those) should show "Beta" and its line (${JSON.stringify(b)})`);
      else note += `; Beta on ${b.got.length ? b.got.join(", ") : "no row yet"} (and drawn when marked)`;
      if (!res || res.clipboardRead !== true || res.clipboardWrite !== true) problems.push(`${name} ${theme}: the clipboard's rows should show on every system (${JSON.stringify(res)})`);
      else note += "; clipboard rows shown";
      // Quick reminders on every system, marked Beta.
      if (res && (res.quickReminders !== true || !res.beta?.got?.includes("Set reminders for you")))
        problems.push(`${name} ${theme}: the quick reminders row should be shown on every system, marked Beta (${JSON.stringify(res)})`);
      else if (res) note += "; quick reminders row shown, Beta";
      if (!res || res.documentsRead !== true) problems.push(`${name} ${theme}: the documents row should show on every system (${JSON.stringify(res)})`);
      else note += "; documents row shown";
    }
    if (name === "permissions-microsoft") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const ok = res?.found && res.form && !res.secretBox && res.notSetUp && res.redirect === "http://localhost/callback" && res.beta && res.betaNote && res.opened;
      if (!ok) problems.push(`${name} ${theme}: Microsoft 365's form should say it isn't set up, ask for a client ID with no secret box, show http://localhost/callback and the Beta mark (${JSON.stringify(res)})`);
      else note += " not set up yet; client ID, no secret box; http://localhost/callback; Beta";
    }
    if (name.startsWith("account-") || name === "refusal" || name === "bar-refusal") {
      // What each made-up account shows (scripts/snap/account.js, refusal.js).
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const want = {
        "account-start": { buttons: ["Open", "Start", "Start"], says: ["$20 plus tax for 25 credits", "$5.99 a month plus tax"] },
        "account-credits": { buttons: ["Open", "Billing"], says: ["12.5 credits left", "10 for $10 plus tax"] },
        "account-card": { buttons: ["Open", "Update card", "Manage"], says: ["Your card was refused", "and renews then"] },
        "account-unreachable": { buttons: ["Open", "Try again"], says: ["can't reach its server"] },
        refusal: { buttons: ["Open Account", "✕"], says: ["Talking to Hope comes with Hope's AI"] },
        "bar-refusal": { buttons: ["Open Account"], says: ["Talking to Hope comes with Hope's AI"] },
      }[name];
      const ok = res?.found && JSON.stringify(res.buttons) === JSON.stringify(want.buttons) && want.says.every((w) => res.text.includes(w));
      if (!ok) problems.push(`${name} ${theme}: should show ${JSON.stringify(want)} (${JSON.stringify(res)})`);
      else note += ` ${want.buttons.join(", ")}`;
    }
    if (name === "settings-updates") {
      // The switch saves "off" and "on"; a newer version shows with a link to the releases page; and
      // a test run never asks GitHub.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const ok =
        res?.found &&
        res.before?.on === true &&
        res.before?.line === false &&
        res.off === "off" &&
        res.on === "on" &&
        /^Hope 9\.9\.9 is out\./.test(res.line ?? "") &&
        res.link === "https://github.com/SkidGod4444/hope/releases/latest" &&
        !/updates: /.test(log);
      if (!ok) problems.push(`${name} ${theme}: the updates switch or its line (${JSON.stringify(res)}; log ${log.includes("updates: ") ? "asked GitHub" : "asked nothing"})`);
      else note += " updates: off and on saved; 9.9.9 shown with the releases link; GitHub never asked";
    }
    if (name === "permissions-theme") {
      // Picking Light in a dark window (Dark in a light one) turns the whole window over, and it stays picked.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const want = theme === "dark" ? ["Light", "light"] : ["Dark", "dark"];
      const ok =
        res?.found &&
        res.buttons?.join() === "Dark,Light,Match the system" &&
        res.before.dark === (theme === "dark") &&
        res.after.dark === (theme !== "dark") &&
        res.before.body !== res.after.body &&
        res.picked === want[0] &&
        res.pref === want[1];
      if (!ok) problems.push(`${name} ${theme}: Theme ${JSON.stringify(res)}`);
      else note += ` ${want[0]} picked: ${res.before.body} → ${res.after.body}`;
    }
    if (name.startsWith("permissions-phone")) {
      // { found, code, paired, switches }: the section is there with its three switches, and the state asked for.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const want = { "permissions-phone": [false, false], "permissions-phone-code": [true, false], "permissions-phone-paired": [false, true] }[name];
      if (!res?.found || res.switches !== 3 || res.code !== want[0] || res.paired !== want[1]) problems.push(`${name} ${theme}: Phone section ${JSON.stringify(res)}`);
      else note += res.code ? " pairing code shown" : res.paired ? " paired, Unpair shown" : " token box and three switches";
    }
    if (name === "crew") {
      // The main agent and the four that aren't idle, in order; a name beside the one under the
      // pointer, inside the window; on the edge; nothing any of them said.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      if (!res?.found || res.states.join() !== "idle,working,needs-you,done,failed" || !/Trip planner/.test(res.named) || !/Needs your OK/.test(res.named) || !res.nameInside || !res.onEdge || res.said)
        problems.push(`${name} ${theme}: ${JSON.stringify(res)}`);
      else note += " five characters, every state, the name inside the window, nothing they said";
    }
    if (name === "caption-hover") {
      // Pointer over the card: Open in Agents and Close in the row under the words, none over the answer.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      if (!res?.found || !res.row || res.buttons.join() !== "Read answers aloud,Open in Agents,Close" || res.covered || !res.inCard)
        problems.push(`${name} ${theme}: buttons ${JSON.stringify(res)}`);
      else note += " buttons in the row under the answer, none over its words";
    }
    if (name === "caption-long-code" || name === "caption-approval-long" || name === "caption-approval-all" || name === "toast-focus") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const ok =
        name === "caption-long-code" ? res?.found && res.hidden === 0 && res.whole && res.lines >= 2
        : name === "caption-approval-long" ? res?.found && res.pre <= 130 && res.scrolls && res.title && res.buttons && /^Show all: \d+ more lines$/.test(res.more ?? "") && res.refused && res.stillWaiting
        : name === "caption-approval-all" ? res?.found && res.whole && res.lastFile && res.showGone && res.stillWaiting
        : res?.found && res.outlineUnfocused === "none" && (res.focused = (() => { try { return JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".focus.script.json", "utf8")).outline; } catch { return null; } })()) === "solid 2px" && res.toast && res.toast.w <= 520 && res.toast.radius === "16px" && res.toast.inWindow;
      if (!ok) problems.push(`${name} ${theme}: ${JSON.stringify(res)}`);
      else
        note +=
          name === "caption-long-code" ? ` long code line wraps (${res.lines} lines), nothing hidden`
          : name === "caption-approval-long" ? ` command box ${res.pre}px and scrolls; question and buttons in view; "${res.more}"; Allow waits until it's all seen`
          : name === "caption-approval-all" ? " Show all: the whole command, its last file too; still waiting for an answer"
          : ` keyboard focus outline ${res.focused} (none without it); toast ${res.toast.w}x${res.toast.h} box`;
    }
    if (name === "caption-long-answer") {
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const faded = (x) => !!x && x.fades && /gradient/.test(x.mask);
      const plain = (x) => !!x && !x.fades && x.mask === "none";
      const why = [];
      if (!plain(res?.short)) why.push("a short answer fades");
      if (!(res?.down?.top > 0)) why.push("the long answer didn't scroll to its newest lines");
      else if (!faded(res.down)) why.push("scrolled down, the top doesn't fade");
      if (!(res?.atStart?.top === 0 && plain(res.atStart))) why.push("back at its start, the top still fades");
      if (!(res?.next?.top === 0 && plain(res.next))) why.push("a short answer to the next question (after a long one) fades");
      if (!faded(res?.end)) why.push("the picture's card (scrolled down) has no fade");
      if (why.length) problems.push(`${name} ${theme}: ${why.join("; ")} (${JSON.stringify(res)})`);
      else note += ` top fades while scrolled down (${res.down.top}px), none at the start, on a short answer, or on the next short answer`;
    }
    if (name === "caption-first-line") {
      // "On it." read while the command still ran, then "Done." after it.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      if (!res?.ok) problems.push(`${name} ${theme}: first line ${JSON.stringify(res)}\n${log.split("\n").filter((l) => /speech|card |turn/.test(l)).slice(-8).join("\n")}`);
      else note += " first line read while working (the card said what it was doing), then the answer";
    }
    if (name === "bar-held") {
      // Said mid-answer: held, the card done with that answer, then asked by itself.
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      const marks = ["bar holds a question until the answer ends", "card done with the answer"].filter((l) => !log.includes(l));
      if (!res?.ok || marks.length) problems.push(`${name} ${theme}: held question ${JSON.stringify(res)}; missing in the log: ${marks.join(", ") || "none"}\n${log.split("\n").filter((l) => /bar |card |turn|caption/.test(l)).slice(-12).join("\n")}`);
      else note += " held, then asked by itself";
    }
    if (name === "caption-stream") {
      // "…; sarvam read 2, 0 to the system voice; streamed 2, first sound 63 ms"
      const m = log.match(/speech: .*sarvam read (\d+), (\d+) to the system voice;? streamed (\d+), first sound (\d+) ms/);
      if (!m) problems.push(`${name} ${theme}: no streamed "speech:" line in the log\n${log.split("\n").filter((l) => /speech|stream|audio|error/i.test(l)).slice(-6).join("\n")}`);
      else if (m[1] !== "2" || m[2] !== "0" || m[3] !== "2") problems.push(`${name} ${theme}: streamed ${m[3]}, sarvam read ${m[1]}, ${m[2]} to the system voice`);
      else note += ` streamed 2 of 2, first sound ${m[4]} ms`;
    }
    if (extra.HOPE_SNAPSHOT_FOLLOW === "grab") {
      // "grab: held at tick 64 after 60 moves, 0 moves after"
      const m = log.match(/grab: held at tick (\d+) after (\d+) moves, (\d+) moves after/);
      if (!m) problems.push(`${name} ${theme}: no "grab:" line in the log (the card never held still)`);
      else {
        const [, at, moves, after] = m.map(Number);
        if (at === 0) problems.push(`${name} ${theme}: never held still, though the pointer headed for it`);
        else if (at < 60) problems.push(`${name} ${theme}: held at tick ${at}, while the pointer only moved beside it`);
        if (moves < 30) problems.push(`${name} ${theme}: followed only ${moves} moves before holding`);
        if (after) problems.push(`${name} ${theme}: moved ${after} times after holding still`);
        note += ` followed ${moves} moves, held at tick ${at}`;
      }
    } else if (extra.HOPE_SNAPSHOT_FOLLOW === "1") {
      // "follow: 148 moves, 3 side changes, 0 on the pointer, 0 off the screen, held for a card 140 ticks with 0 moves"
      const m = log.match(/follow: (\d+) moves, (\d+) side changes, (\d+) on the pointer, (\d+) off the screen, held for a card (\d+) ticks with (\d+) moves/);
      if (!m) problems.push(`${name} ${theme}: no "follow:" line in the log`);
      else {
        const [, moves, , under, outside, held, movedHeld] = m.map(Number);
        if (moves < 50) problems.push(`${name} ${theme}: the card moved only ${moves} times`);
        if (under) problems.push(`${name} ${theme}: the card was on the pointer ${under} times`);
        if (outside) problems.push(`${name} ${theme}: the card was off the screen ${outside} times`);
        if (held < 20) problems.push(`${name} ${theme}: never held still for the waiting card (${held} ticks)`);
        if (movedHeld) problems.push(`${name} ${theme}: moved ${movedHeld} times while a card waited`);
        note += ` ${moves} moves, held ${held} ticks`;
      }
    }
    if (name.startsWith("chat") && !as && process.platform !== "darwin") {
      // Windows/Linux: the system's window buttons are drawn over the chat's top right. They must be
      // there, and no header button may sit under them.
      const m = JSON.parse(fs.readFileSync(file.replace(/\.png$/, ".json"), "utf8"));
      if (!m.controls?.visible) problems.push(`chat ${theme}: the window buttons overlay isn't on (${JSON.stringify(m.controls)})`);
      else {
        const [fx, fw] = m.controls.free;
        for (const b of m.parts.filter((p) => p.sel === "button" && p.y < 56 && p.x + p.w > fx + fw))
          problems.push(`chat ${theme}: "${b.text}" sits under the window buttons (ends at ${b.x + b.w}, free up to ${fx + fw})`);
        note += ` window buttons from x ${fx + fw}`;
      }
    }
    if (name === "log-file") {
      let text = "";
      try {
        text = fs.readFileSync(path.join(env.HOPE_LOG_DIR, "main.log"), "utf8");
      } catch {}
      fs.rmSync(env.HOPE_LOG_DIR, { recursive: true, force: true });
      const kept = new Set(text.split(/\r?\n/));
      const printed = log.split(/\r?\n/).filter((l) => /^\d\d:\d\d:\d\d\.\d{3} hope: |^hope-core: /.test(l));
      const missing = printed.filter((l) => !kept.has(l));
      const why = [];
      if (!/^=== Hope \S+ started /m.test(text)) why.push("no start line in the file");
      if (!/^\d\d:\d\d:\d\d\.\d{3} hope: turn started: chat [0-9a-f]{8} on echo$/m.test(text)) why.push("no app line (turn started: its chat and engine) in the file");
      if (!/^hope-core: a turn crashed/m.test(text)) why.push("no core line (a turn crashed) in the file");
      if (!/hope-core: a turn crashed/.test(log)) why.push("the core's line no longer reaches the app's output");
      let res = null;
      try {
        res = JSON.parse(fs.readFileSync(file.replace(/\.png$/, "") + ".script.json", "utf8"));
      } catch {}
      if (!res?.shown) why.push(`the card never showed the agent's last words, "About to crash." (${JSON.stringify(res)})`);
      else if (!res.held) why.push(`the card didn't stay under the pointer, so the picture depends on when it's taken (${JSON.stringify(res)})`);
      if (missing.length) why.push(`${missing.length} of ${printed.length} printed lines not in the file, first: ${missing[0]}`);
      if (why.length) problems.push(`${name} ${theme}: ${why.join("; ")}`);
      else note += ` log file holds all ${printed.length} lines, the core's too`;
    }
    // A check failed: the core's own complaints (a crash prints "panicked"), and the end of the log
    // as it was, whatever the check looked for.
    if (problems.length > problemsBefore) {
      // The whole log beside the picture (CI keeps both), for what the last lines don't show.
      fs.writeFileSync(file.replace(/\.png$/, ".log"), log);
      const lines = log.split("\n");
      const said = lines.filter((l) => /panicked|hope-core:/.test(l)).slice(-8);
      if (said.length) problems[problems.length - 1] += `\n  core said:\n  ${said.join("\n  ")}`;
      problems[problems.length - 1] += `\n  log's last lines:\n  ${lines.filter((l) => l.trim()).slice(-20).join("\n  ")}`;
    }
    console.log(`ok  ${path.basename(file)}${note}`);
  }

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`\nall pictures in ${out}`);
