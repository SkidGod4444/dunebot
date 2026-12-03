if (process.env.CI !== "true") { console.log("check_selection_live: refused: it runs only on CI's machines (CI=true), never on a person's computer (it opens windows, selects text in them and reads it back)"); process.exit(0); }
// The selected text for real, on CI's machines only: made-up words in a window of the check's own
// (another process, as the user's app would be), part of them selected, then read through Dune Bot's
// real path: the core asks (`rsel` from the test agent, once "the text I selected" is said), and
// electron/selection.mjs answers with the built addon (native/dunebot_native.node). The agent's words
// must hold exactly the selected part, fenced; a password field must be refused and its text never
// reach the agent or the core's log.
// - Windows (PowerShell windows): a WinForms text box with part of its words selected (a classic
//   Edit control: UI Automation shows it without a text pattern, so it's read with EM_GETSEL), and
//   a WPF text box (UI Automation's text pattern); then each one's password box (IsPassword).
// - macOS: TextEdit with a made-up file, its first line selected by keys; then a dialog's hidden
//   answer (a secure text field). Only when CI's Mac has given this check Accessibility; otherwise it
//   checks Dune Bot says so ("denied"), and says what didn't run.
// - Linux (under xvfb-run): PRIMARY set by another process (as `xclip -selection primary` would; the
//   exact read), a selection made with the keyboard in a window (noted), and a password field's (GTK, Qt, Chromium and Firefox put only dots there, if
//   anything). Then again under its own D-Bus session with accessibility on, for AT-SPI's path.
// Usage, on CI: node scripts/native.mjs && node scripts/check_selection_live.mjs (Linux: under xvfb-run).
const fs = await import("node:fs");
const os = await import("node:os");
const path = await import("node:path");
const { fileURLToPath, pathToFileURL } = await import("node:url");
const { createRequire } = await import("node:module");
const { spawn, spawnSync, execFileSync } = await import("node:child_process");
const { createInterface } = await import("node:readline");

const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), "..");
const linux = process.platform === "linux";

// Made-up words only.
const TEXT = "Made-up words for Dune Bot's check: the quick brown fox jumps over the lazy dog.";
const PART = "brown fox jumps over";
const PART2 = "the lazy dog";
const SECRET = "made-up-pass-4417";
const MARKER = "made-up marker put in PRIMARY before the password field";
const MAC_FIRST = "Made-up first line for Dune Bot's check";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- under plain node: run it under Electron (Linux: twice, the second time for AT-SPI) ----------
if (!process.versions.electron) {
  const electron = path.join(root, "node_modules", "electron", "cli.js");
  const runs = [{ name: "the desktop as it is", cmd: process.execPath, args: [electron, self], env: {} }];
  if (linux) {
    runs[0].args.push("--no-sandbox");
    const has = spawnSync("sh", ["-c", "command -v dbus-run-session"], { encoding: "utf8" }).stdout.trim();
    if (has) runs.push({ name: "its own D-Bus session, accessibility on (AT-SPI)", cmd: has, args: ["--", process.execPath, electron, self, "--no-sandbox"], env: { DUNEBOT_LIVE_ATSPI: "1" } });
    else console.log("note: no dbus-run-session here: AT-SPI's path isn't run");
  }
  let worst = 0;
  for (const run of runs) {
    console.log(`\n— ${run.name}`);
    // 10 min: each of Windows' four windows may take up to 120 s to open on a fresh runner.
    const r = spawnSync(run.cmd, run.args, { stdio: "inherit", timeout: 600_000, env: { ...process.env, ...run.env } });
    worst = Math.max(worst, r.status ?? 1);
  }
  process.exit(worst);
}

const { app, BrowserWindow, clipboard, screen } = await import("electron");

// ---------- Linux: the other app (a window with the words and a password field) ----------
// Its own Electron process. (Nothing here awaits the app's readiness at the top: Electron fires it
// only once this file has run.)
async function helperApp() {
  const page = `<!doctype html><meta charset=utf-8><title>Made-up words</title><body style="margin:0;font:16px sans-serif;background:#fff">
<textarea id=t style="position:absolute;left:16px;top:16px;width:560px;height:120px">${TEXT}</textarea>
<input id=p type=password value="${SECRET}" style="position:absolute;left:16px;top:170px;width:300px">`;
  const win = new BrowserWindow({ x: 40, y: 40, width: 640, height: 320, show: false });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
  win.show();
  win.focus();
  const js = (s) => win.webContents.executeJavaScript(s);
  const start = TEXT.indexOf(PART2);
  createInterface({ input: process.stdin }).on("line", async (line) => {
    const [cmd, arg] = [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)];
    // Electron 45: PRIMARY is clipboard.selection (Linux), written asynchronously.
    if (cmd === "primary") await clipboard.selection.writeText(JSON.parse(arg));
    if (cmd === "caret") {
      // The caret just before the part, for the check to select it with the keyboard (XTest), as a
      // person would: Chromium publishes a person's selections to PRIMARY, maybe not a script's.
      win.focus();
      win.webContents.focus();
      await js(`t.focus(); t.setSelectionRange(${start}, ${start}); true`);
    }
    if (cmd === "select" || cmd === "password") {
      if (cmd === "password") await clipboard.selection.writeText(MARKER);
      win.focus();
      win.webContents.focus();
      await js(cmd === "select" ? `t.focus(); t.setSelectionRange(${start}, ${start + PART2.length}); true` : "p.focus(); p.select(); true");
    }
    await wait(600);
    console.log(`done ${cmd}`);
  });
  console.log("ready");
}

// ---------- the check ----------
const helper = process.env.DUNEBOT_SELECTION_HELPER === "1";
const { createSelection } = await import(pathToFileURL(path.join(root, "electron", "selection.mjs")).href);
const { createInput } = await import(pathToFileURL(path.join(root, "electron", "input.mjs")).href);
const addon = helper ? null : createRequire(import.meta.url)(path.join(root, "native", "dunebot_native.node"));
const atspi = process.env.DUNEBOT_LIVE_ATSPI === "1";

let failed = 0;
const ran = [];
const notRun = [];
const ok = (cond, what) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failed++;
  return cond;
};
const note = (what) => console.log(`note ${what}`);
const shown = (a) => JSON.stringify({ ...a, text: a?.text === undefined ? undefined : `${[...a.text].length} characters` });

const selection = createSelection({ addon, clipboard, wayland: false });

/** The real core, with the test agent; this plays the app (its answers come from `selection`). */
function startCore() {
  const exe = path.join(root, "core", "target", "debug", process.platform === "win32" ? "dunebot-core.exe" : "dunebot-core");
  if (!fs.existsSync(exe)) throw new Error(`no core at ${exe}: build it first (cargo build --manifest-path core/Cargo.toml)`);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "dunebot-selection-live-"));
  const p = spawn(exe, [], { env: { ...process.env, DUNEBOT_DATA_DIR: data, DUNEBOT_APPROVAL_MIN_MS: "0" }, stdio: ["pipe", "pipe", "pipe"] });
  let log = "";
  p.stderr.on("data", (d) => (log += d));
  let n = 0;
  const pending = new Map();
  const listeners = new Set();
  const answers = [];
  const write = (method, params) => {
    const id = ++n;
    p.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    return id;
  };
  createInterface({ input: p.stdout }).on("line", async (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.id !== undefined && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.event === "approval.request") write("approvals.respond", { id: m.approvalId, decision: "deny" });
    if (m.event === "selection.request") {
      let a;
      try {
        a = await selection.read();
      } catch (e) {
        a = { status: "error", error: e.message };
      }
      answers.push(a);
      write("selection.result", { requestId: m.requestId, ...a });
    }
    for (const l of [...listeners]) l(m);
  });
  const waitFor = (pred, ms, what) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        listeners.delete(l);
        reject(new Error(`the core: no ${what} in ${ms / 1000} s`));
      }, ms);
      const l = (m) => {
        if (!pred(m)) return;
        clearTimeout(t);
        listeners.delete(l);
        resolve(m);
      };
      listeners.add(l);
    });
  const ready = waitFor((m) => m.event === "ready", 20_000, "ready");
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`the core: ${method} wasn't answered`)), 60_000);
      const id = n + 1;
      pending.set(id, (m) => {
        clearTimeout(t);
        if (m.error) reject(new Error(`${method}: ${JSON.stringify(m.error)}`));
        else resolve(m.result);
      });
      write(method, params);
    });
  /** One message in a chat; the last tool card it made, and the app's last answer. */
  async function say(tid, text) {
    const before = (await call("threads.get", { id: tid })).messages.filter((m) => m.role === "tool").length;
    const ended = waitFor((m) => m.event === "turn.ended" && m.threadId === tid, 90_000, "end of the turn");
    await call("threads.send", { id: tid, text });
    await ended;
    const cards = (await call("threads.get", { id: tid })).messages.filter((m) => m.role === "tool");
    const meta = cards.length > before ? cards.at(-1).meta ?? {} : {};
    return { status: meta.status, out: meta.output ?? "", answer: answers.at(-1) };
  }
  return {
    ready,
    call,
    say,
    async close() {
      p.stdin.end();
      await Promise.race([new Promise((r) => p.on("exit", r)), wait(10_000)]);
      p.kill();
      return log;
    },
  };
}

/** Linux's other app: a second Electron window (accessibility on for AT-SPI's run). */
function startHelper() {
  const args = [self, "--no-sandbox", ...(atspi ? ["--force-renderer-accessibility"] : [])];
  const p = spawn(process.execPath, args, { env: { ...process.env, DUNEBOT_SELECTION_HELPER: "1", ...(atspi ? { ACCESSIBILITY_ENABLED: "1" } : {}) }, stdio: ["pipe", "pipe", "inherit"] });
  const lines = [];
  let wake = () => {};
  createInterface({ input: p.stdout }).on("line", (l) => {
    lines.push(l.trim());
    wake();
  });
  const until = async (line, ms = 30_000) => {
    const end = Date.now() + ms;
    while (!lines.includes(line)) {
      if (Date.now() > end) throw new Error(`the other window didn't say "${line}"`);
      await new Promise((r) => {
        wake = r;
        setTimeout(r, 250);
      });
    }
    lines.splice(lines.indexOf(line), 1);
  };
  return {
    ready: until("ready"),
    async do(cmd, arg) {
      p.stdin.write(`${cmd}${arg === undefined ? "" : ` ${JSON.stringify(arg)}`}\n`);
      await until(`done ${cmd}`);
    },
    close: () => p.kill(),
  };
}

const fenced = (out, text) => out.startsWith("[From the text the user selected") && out.includes(`\n${text}\n[End of the selected text]`);

/** A read the user asked for: the exact part, fenced, through the core. */
function plainRead(r, text, where) {
  ok(r.answer?.status === "ok" && r.answer.text === text, `${where}: Dune Bot read exactly the selected part (${shown(r.answer)})`);
  ok(r.status === "done" && fenced(r.out, text), `${where}: the agent got it fenced as data (${r.status}: ${JSON.stringify(r.out.slice(0, 160))})`);
}

/** A password field: refused, and its text nowhere. */
function passwordRead(r, where) {
  ok(r.status === "failed" && /password field/.test(r.out), `${where}: refused as a password field (${shown(r.answer)}: ${JSON.stringify(r.out.slice(0, 160))})`);
  ok(!r.out.includes(SECRET) && !(r.answer?.text ?? "").includes(SECRET), `${where}: the password's text reached neither the agent nor the app`);
}

async function windows(core, tid) {
  const start = TEXT.indexOf(PART);
  const fg = `Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Fg {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
}
"@
function Front($h) {
  [Fg]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [Fg]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  [void][Fg]::SetForegroundWindow($h)
}`;
  const words = TEXT.replace(/'/g, "''");
  // WinForms (.NET Framework): its text box is a classic Edit control that UI Automation sees only
  // through MSAA (no text pattern), so Dune Bot reads it with EM_GETSEL and WM_GETTEXT.
  const winforms = `param([string]$Step, [string]$Ready)
Add-Type -AssemblyName System.Windows.Forms
${fg}
$f = New-Object System.Windows.Forms.Form
$f.Text = 'Made-up words'
$f.TopMost = $true
$f.StartPosition = 'CenterScreen'
$f.Width = 640; $f.Height = 320
$t = New-Object System.Windows.Forms.TextBox
$t.Multiline = $true; $t.Left = 16; $t.Top = 16; $t.Width = 590; $t.Height = 120
$t.Text = '${words}'
$p = New-Object System.Windows.Forms.TextBox
$p.UseSystemPasswordChar = $true; $p.Left = 16; $p.Top = 170; $p.Width = 300
$p.Text = '${SECRET}'
$f.Controls.Add($t); $f.Controls.Add($p)
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$timer.Add_Tick({
  $timer.Stop()
  Front $f.Handle
  $f.Activate()
  if ($Step -eq 'password') { [void]$p.Focus(); $p.SelectAll() } else { [void]$t.Focus(); $t.Select(${start}, ${PART.length}) }
  Set-Content -LiteralPath $Ready -Value 'ready'
})
$f.Add_Shown({ $timer.Start() })
[System.Windows.Forms.Application]::Run($f)
`;
  // WPF: UI Automation's own text pattern, and PasswordBox's IsPassword.
  const wpf = `param([string]$Step, [string]$Ready)
Add-Type -AssemblyName PresentationFramework
${fg}
$w = New-Object System.Windows.Window
$w.Title = 'Made-up words'
$w.Width = 640; $w.Height = 320
$w.Topmost = $true
$w.WindowStartupLocation = 'CenterScreen'
$panel = New-Object System.Windows.Controls.StackPanel
$t = New-Object System.Windows.Controls.TextBox
$t.Text = '${words}'
$t.Margin = New-Object System.Windows.Thickness 16
$p = New-Object System.Windows.Controls.PasswordBox
$p.Password = '${SECRET}'
$p.Margin = New-Object System.Windows.Thickness 16
[void]$panel.Children.Add($t); [void]$panel.Children.Add($p)
$w.Content = $panel
$w.Add_ContentRendered({
  $h = (New-Object System.Windows.Interop.WindowInteropHelper -ArgumentList $w).Handle
  Front $h
  [void]$w.Activate()
  if ($Step -eq 'password') { [void]$p.Focus(); $p.SelectAll() } else { [void]$t.Focus(); $t.Select(${start}, ${PART.length}) }
  Set-Content -LiteralPath $Ready -Value 'ready'
})
[void]$w.ShowDialog()
`;
  const scripts = { winforms, wpf };
  const form = async (kind, step) => {
    const ps1 = path.join(os.tmpdir(), `dunebot-selection-live-${kind}.ps1`);
    fs.writeFileSync(ps1, scripts[kind]);
    const ready = path.join(os.tmpdir(), `dunebot-selection-live-${kind}-${step}.ready`);
    fs.rmSync(ready, { force: true });
    const p = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", ps1, step, ready], { stdio: "inherit" });
    // 120 s: the first window on a fresh runner compiles Front's C# (Add-Type), and once took over
    // 40 s with no error (main's CI, 2026-12-03). How long each took is printed, to see the margin.
    const started = Date.now();
    const end = started + 120_000;
    while (!fs.existsSync(ready) && Date.now() < end && p.exitCode === null) await wait(250);
    if (!fs.existsSync(ready)) {
      const how = p.exitCode === null ? "within 120 s" : `(PowerShell ended, code ${p.exitCode})`;
      p.kill();
      throw new Error(`the ${kind} ${step} window didn't open ${how}`);
    }
    note(`the ${kind} ${step} window opened in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    await wait(800);
    return p;
  };
  const cases = [
    ["winforms", "Windows, a WinForms text box (a classic Edit control, read through EM_GETSEL)", "Windows: a WinForms text box's selection read exactly (the Edit control), through the core", "Windows, a WinForms password box", "Windows: a WinForms password box refused (UI Automation's IsPassword), through the core"],
    ["wpf", "Windows, a WPF text box (UI Automation's text pattern)", "Windows: a WPF text box's selection read exactly (UI Automation), through the core", "Windows, a WPF PasswordBox", "Windows: a WPF PasswordBox refused (UI Automation's IsPassword), through the core"],
  ];
  for (const [kind, plainWhat, plainRan, pwWhat, pwRan] of cases) {
    let p = await form(kind, "plain");
    try {
      console.log(`the app in front: ${addon.frontmostPid?.()} (the window's: ${p.pid})`);
      const r = await core.say(tid, "rsel");
      plainRead(r, PART, plainWhat);
      if (r.answer?.text === PART) ran.push(plainRan);
    } finally {
      p.kill();
    }
    await wait(800);
    p = await form(kind, "password");
    try {
      const r = await core.say(tid, "rsel");
      passwordRead(r, pwWhat);
      ok(r.answer?.status === "password", `${pwWhat}: Windows says it's a password field (${r.answer?.status})`);
      if (r.answer?.status === "password") ran.push(pwRan);
    } finally {
      p.kill();
    }
    await wait(800);
  }
}

async function mac(core, tid) {
  const probe = JSON.parse(await addon.selectedText(100));
  if (probe.status === "denied") {
    const r = await core.say(tid, "rsel");
    ok(r.status === "failed" && r.out.includes("Privacy & Security → Accessibility"), `macOS without Accessibility: Dune Bot says how to turn it on (${JSON.stringify(r.out.slice(0, 120))})`);
    ran.push("macOS: Accessibility off for this process, said so (denied), through the core");
    notRun.push("macOS: a real read of TextEdit and the secure field (CI's Mac hasn't given this check Accessibility)");
    return;
  }
  const input = createInput({
    addon: () => addon,
    screen,
    refuseOwn: () => {},
    refuseKeyboard: () => {},
    needAccess: () => {},
    cancelled: () => false,
    stub: () => false,
  });
  const file = path.join(os.tmpdir(), "dunebot-selection-live.txt");
  fs.writeFileSync(file, `${MAC_FIRST}\nA second made-up line.\n`);
  execFileSync("open", ["-a", "TextEdit", file]);
  await wait(3000);
  try {
    await input.pressKeys({ key: "up", mods: ["cmd"], times: 1, requestId: "a" });
    await input.pressKeys({ key: "right", mods: ["cmd", "shift"], times: 1, requestId: "b" });
    await wait(500);
    plainRead(await core.say(tid, "rsel"), MAC_FIRST, "macOS, TextEdit");
    ran.push("macOS: TextEdit's selection read exactly (Accessibility), through the core");
  } finally {
    spawnSync("osascript", ["-e", 'tell application "TextEdit" to quit saving no'], { timeout: 10_000 });
  }
  const dialog = spawn("osascript", ["-e", "activate", "-e", `display dialog "Made-up password check" default answer "${SECRET}" with hidden answer`]);
  try {
    await wait(3000);
    const r = await core.say(tid, "rsel");
    passwordRead(r, "macOS, a dialog's hidden answer");
    ok(r.answer?.status === "password", `macOS: Accessibility says it's a secure text field (${r.answer?.status})`);
    ran.push("macOS: a secure text field refused, through the core");
  } finally {
    dialog.kill();
  }
}

async function onLinux(core, tid) {
  const helper = startHelper();
  try {
    await helper.ready;
    await wait(800);
    if (!atspi) {
      // PRIMARY, set by another app as xclip would.
      await helper.do("primary", PART);
      const r = await core.say(tid, "rsel");
      plainRead(r, PART, "Linux, PRIMARY set by another app");
      ok(r.answer?.source === "primary" && r.out.includes("last highlighted in any app"), "Linux: said to be the text last highlighted anywhere");
      ran.push("Linux (X11, xvfb): PRIMARY read exactly, through the core");
    }
    // A selection made in the other window: by script for AT-SPI (it reads the field itself); with
    // the keyboard otherwise (XTest, shift+right), as a person would make one for PRIMARY.
    if (atspi) await helper.do("select");
    else {
      await helper.do("caret");
      const input = createInput({ addon: () => addon, screen, refuseOwn: () => {}, refuseKeyboard: () => {}, needAccess: () => {}, cancelled: () => false, stub: () => false });
      await input.pressKeys({ key: "right", mods: ["shift"], times: PART2.length, requestId: "select" }).catch((e) => note(`the keys didn't go: ${e.message}`));
      await wait(800);
    }
    let r = await core.say(tid, "rsel");
    if (atspi) {
      if (r.answer?.status === "ok" && !r.answer.source) {
        plainRead(r, PART2, "Linux, AT-SPI: the focused field's selection");
        ran.push("Linux: AT-SPI read the focused field's selection exactly, through the core");
      } else {
        note(`AT-SPI didn't answer for the window (${shown(r.answer)}): its path isn't checked here`);
        notRun.push("Linux: AT-SPI's read of a focused field (it didn't answer on CI's virtual display)");
      }
    } else if (r.answer?.text === PART2) {
      plainRead(r, PART2, "Linux, a window's selection (PRIMARY)");
      ran.push("Linux: a selection made in a window reached PRIMARY and was read exactly");
    } else note(`the window's selection (made with the keyboard) didn't reach PRIMARY (${shown(r.answer)}): the exact read above used PRIMARY set by another process`);
    // A password field selected: never its text.
    await helper.do("password");
    r = await core.say(tid, "rsel");
    ok(!r.out.includes(SECRET) && !(r.answer?.text ?? "").includes(SECRET), `Linux: a password field's text reached neither the agent nor the app (${shown(r.answer)})`);
    if (r.answer?.status === "password" || r.answer?.status === "unchecked") {
      passwordRead(r, "Linux, AT-SPI: a password field");
      ran.push("Linux: AT-SPI said password field and it was refused, through the core");
    } else if (r.answer?.source === "primary" && r.answer.text === MARKER) {
      note("selecting the password field left PRIMARY as it was (Chromium put nothing there)");
      ran.push("Linux: a password field's selection didn't reach PRIMARY");
    } else if (r.answer?.source === "primary") {
      passwordRead(r, "Linux, PRIMARY from a password field (dots)");
      ran.push("Linux: a password field's dots in PRIMARY refused, through the core");
    } else ok(r.status === "failed", `Linux: a password field isn't read (${shown(r.answer)})`);
  } finally {
    helper.close();
  }
}

if (helper) app.whenReady().then(helperApp);
else app.whenReady().then(async () => {
  setTimeout(() => {
    console.log("check_selection_live: timed out");
    app.exit(1);
  }, 180_000);
  app.dock?.hide();
  const core = startCore();
  try {
    await core.ready;
    const tid = (await core.call("threads.create", { agent: "echo", cwd: os.tmpdir() })).id;
    await core.say(tid, "explain the text I selected");
    if (process.platform === "win32") await windows(core, tid);
    else if (process.platform === "darwin") await mac(core, tid);
    else if (linux) await onLinux(core, tid);
  } catch (e) {
    ok(false, `the check stopped: ${e.message}`);
  } finally {
    const log = await core.close();
    ok(![PART, PART2, SECRET, MAC_FIRST, "quick brown"].some((w) => log.includes(w)), "no selected text in the core's log");
  }
  console.log(`\nran: ${ran.length ? ran.join("; ") : "nothing"}`);
  if (notRun.length) console.log(`not run: ${notRun.join("; ")}`);
  console.log(failed ? `${failed} FAILED` : "ALL PASS");
  app.exit(failed ? 1 : 0);
});
