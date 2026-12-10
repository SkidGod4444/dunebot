// The Hope account (sign-in with Clerk, electron/account*.mjs):
//   - which publishable keys turn it on, and the sign-in page's policy (Clerk's hosts only);
//   - the token file keeps only Clerk's own keys, encrypted, and nothing at all without a keystore;
//   - after `vite build`: Hope's own page keeps its strict policy and carries no Clerk code;
//   - in real Electron: Clerk's bundled bridge loads, and its bundled preload works in a sandboxed
//     window (stand-in keystore: no Keychain prompt).
//   bun run account && bunx vite build && node scripts/check_account.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { accountConfig, accountCsp, fapiHostOf, isAccountLink } from "../electron/account-config.mjs";
import { clerkStorage } from "../electron/account-store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failed = 0;
// Inside Electron the lines are kept and written to a file at the end: Electron's stdout can lose
// its last lines when the app exits.
const electronLines = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  const line = `${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`;
  if (process.versions.electron) electronLines.push(line);
  else console.log(line);
  if (!ok) failed++;
};
const pk = (kind, text) => `pk_${kind}_${Buffer.from(text).toString("base64")}`;
const HOST = "made-up-slug-12.clerk.accounts.dev";

// A stand-in for Electron's safeStorage: reversible, and visibly not the plain text.
const fakeSafeStorage = ({ available = true, backend = "keychain" } = {}) => ({
  isEncryptionAvailable: () => available,
  getSelectedStorageBackend: () => backend,
  encryptString: (s) => Buffer.from(`enc:${Buffer.from(s).toString("hex")}`),
  decryptString: (b) => {
    const t = b.toString();
    if (!t.startsWith("enc:")) throw new Error("bad");
    return Buffer.from(t.slice(4), "hex").toString();
  },
});

if (!process.versions.electron) {
  // ---------- keys and settings ----------
  check("a test key names its host", fapiHostOf(pk("test", `${HOST}$`)), HOST);
  check("a live key names its host", fapiHostOf(pk("live", "clerk.tryhope.app$")), "clerk.tryhope.app");
  check("a secret key is not a publishable key", fapiHostOf(`sk_test_${Buffer.from(`${HOST}$`).toString("base64")}`), null);
  check("no $ at the end: refused", fapiHostOf(pk("test", HOST)), null);
  check("a host that would break the policy: refused", fapiHostOf(pk("test", "evil.test; script-src *$")), null);
  check("garbage: refused", fapiHostOf("pk_test_!!!"), null);
  check("no key: sign-in off", accountConfig({}, ""), null);
  check("the build's key", accountConfig({}, JSON.stringify({ publishableKey: pk("live", "clerk.tryhope.app$") }))?.fapiHost, "clerk.tryhope.app");
  check("the environment wins over the build", accountConfig({ HOPE_CLERK_PUBLISHABLE_KEY: pk("test", `${HOST}$`) }, JSON.stringify({ publishableKey: pk("live", "clerk.tryhope.app$") }))?.fapiHost, HOST);
  check("a broken build file: off", accountConfig({}, "{not json"), null);
  const csp = accountCsp(HOST);
  check("the sign-in policy names the instance's host for scripts", csp.includes(`script-src 'self' 'unsafe-inline' https://${HOST} `), true);
  check("…and allows nothing else by default", csp.startsWith("default-src 'self';") && !/default-src[^;]*\*/.test(csp), true);
  check("hope:// links are sign-in links", [isAccountLink("hope://renderer/?__clerk_oauth_attempt=x"), isAccountLink("--bar"), isAccountLink("https://x")], [true, false, false]);

  // ---------- the token file ----------
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hope-account-"));
  const file = path.join(dir, "account", "clerk-session.json");
  const s = clerkStorage({ file, safeStorage: fakeSafeStorage() });
  s.setItem("hope_settings", "x");
  s.setItem("__clerk_client_jwt", "client-token-made-up");
  check("only Clerk's own keys are kept", [s.getItem("hope_settings"), s.getItem("__clerk_client_jwt")], [null, "client-token-made-up"]);
  const onDisk = fs.readFileSync(file, "utf8");
  check("on disk, encrypted: the token itself isn't in the file", onDisk.includes("client-token-made-up"), false);
  check("on disk, nothing but Clerk's key", Object.keys(JSON.parse(onDisk)), ["__clerk_client_jwt"]);
  if (process.platform !== "win32") check("the file is the user's alone", fs.statSync(file).mode & 0o777, 0o600);
  check("a later start reads it back", clerkStorage({ file, safeStorage: fakeSafeStorage() }).getItem("__clerk_client_jwt"), "client-token-made-up");
  check("names that only look like Clerk's: refused", [s.getItem("__clerk_../x"), s.getItem("__CLERK_x"), s.getItem("")], [null, null, null]);
  s.removeItem("__clerk_client_jwt");
  check("signing out removes it", [s.getItem("__clerk_client_jwt"), Object.keys(JSON.parse(fs.readFileSync(file, "utf8")))], [null, []]);
  for (const [why, opts] of [["no keystore", { available: false }], ["Linux's basic_text (a fixed key)", { backend: "basic_text" }]]) {
    const f = path.join(dir, `${opts.backend ?? "none"}.json`);
    const t = clerkStorage({ file: f, safeStorage: fakeSafeStorage(opts) });
    t.setItem("__clerk_client_jwt", "made-up");
    check(`${why}: kept until Hope quits, never written`, [t.getItem("__clerk_client_jwt"), fs.existsSync(f)], ["made-up", false]);
  }
  fs.writeFileSync(file, JSON.stringify({ __clerk_client_jwt: Buffer.from("not ours").toString("base64") }));
  check("a value it can't decrypt: signed out", clerkStorage({ file, safeStorage: fakeSafeStorage() }).getItem("__clerk_client_jwt"), null);
  fs.rmSync(dir, { recursive: true, force: true });

  // ---------- the built pages ----------
  const ui = path.join(root, "dist", "ui");
  if (!fs.existsSync(path.join(ui, "account.html"))) {
    console.log("FAIL the pages aren't built with the sign-in page: run bunx vite build");
    failed++;
  } else {
    const index = fs.readFileSync(path.join(ui, "index.html"), "utf8");
    const account = fs.readFileSync(path.join(ui, "account.html"), "utf8");
    check(
      "Hope's page keeps its strict policy",
      index.includes(`content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"`),
      true,
    );
    check("the sign-in page gets its policy from the window, not a meta tag", /Content-Security-Policy/i.test(account), false);
    // Every script Hope's page loads, following imports: none of it is Clerk's.
    const reach = (html) => {
      const seen = new Set();
      const todo = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
      while (todo.length) {
        const rel = todo.pop();
        if (seen.has(rel)) continue;
        seen.add(rel);
        const code = fs.readFileSync(path.join(ui, rel), "utf8");
        for (const m of code.matchAll(/(?:from|import)\s*\(?\s*["']\.\/([^"']+\.js)["']/g)) todo.push(`assets/${m[1]}`);
      }
      return [...seen];
    };
    const clerkIn = (files) => files.filter((f) => /__clerk|clerk\.com/i.test(fs.readFileSync(path.join(ui, f), "utf8")));
    const hopeFiles = reach(index);
    check("Hope's page loads scripts (the walk found them)", hopeFiles.length > 0, true);
    check("none of Hope's page's scripts carry Clerk's code", clerkIn(hopeFiles), []);
    check("the sign-in page's do (so the check above means something)", clerkIn(reach(account)).length > 0, true);
  }

  // ---------- real Electron ----------
  const bundles = ["bridge.mjs", "preload.cjs"].map((f) => path.join(root, "dist", "account", f));
  if (!bundles.every((f) => fs.existsSync(f))) {
    console.log("FAIL Clerk's bundles aren't built: run bun run account");
    failed++;
  } else {
    const { spawnSync } = await import("node:child_process");
    // Electron's folder for this run: made and removed here (Electron leaves it busy until it's gone).
    const edir = fs.mkdtempSync(path.join(os.tmpdir(), "hope-account-e-"));
    const args = [path.join(root, "node_modules", "electron", "cli.js"), fileURLToPath(import.meta.url)];
    // CI's Linux runners have no setuid sandbox helper (as in check_keychain.mjs). The windows here
    // still get Electron's sandboxed preload, which is what is checked.
    if (process.platform === "linux") args.push("--no-sandbox");
    const r = spawnSync(process.execPath, args, {
      stdio: "inherit",
      timeout: 60_000,
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: "", HOPE_ACCOUNT_CHECK_DIR: edir },
    });
    let result = null;
    try {
      result = JSON.parse(fs.readFileSync(path.join(edir, "result.json"), "utf8"));
    } catch {}
    fs.rmSync(edir, { recursive: true, force: true, maxRetries: 5 });
    for (const line of result?.lines ?? []) console.log(line);
    if (!result) {
      console.log(`FAIL the Electron part didn't finish (ended with ${r.status ?? r.signal})`);
      failed++;
    } else if (result.failed || r.status !== 0) failed += result.failed || 1;
  }
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
}

// ---------- inside Electron ----------
const { app, BrowserWindow, protocol, session } = await import("electron");
// hope:// for this run only, as Clerk registers it (no system registration: Clerk isn't given it).
protocol.registerSchemesAsPrivileged([{ scheme: "hope", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const { accountPages } = await import("../electron/account.mjs");
const { pathToFileURL } = await import("node:url");
// Closing the first window must not end the run (Electron quits when no window is left, with 0).
app.on("window-all-closed", () => {});
const dir = process.env.HOPE_ACCOUNT_CHECK_DIR;
if (!dir) throw new Error("run as node scripts/check_account.mjs");
app.setPath("userData", dir);
const { createClerkBridge } = await import(pathToFileURL(path.join(root, "dist", "account", "bridge.mjs")).href);
// No renderer scheme: that would register hope:// with the system.
const bridge = createClerkBridge({ storage: clerkStorage({ file: path.join(dir, "clerk-session.json"), safeStorage: fakeSafeStorage() }), manageSingleInstanceLock: false });
check("Clerk's bundled bridge loads and starts", typeof bridge.cleanup, "function");
// Not awaited at the top: Electron fires ready only once this file's top-level awaits are done.
app.whenReady().then(async () => {
const win = new BrowserWindow({
  show: false,
  webPreferences: { preload: path.join(root, "dist", "account", "preload.cjs"), partition: "hope-account-check", contextIsolation: true, sandbox: true, nodeIntegration: false },
});
await win.loadURL("data:text/html,<p>sign-in check</p>");
const got = await win.webContents.executeJavaScript(`(async () => {
  const b = window.__clerk_internal_electron;
  if (!b) return { bridge: false };
  await b.tokenCache.saveToken("__clerk_client_jwt", "made-up-client-token");
  await b.tokenCache.saveToken("hope_anthropic_key", "made-up");
  return {
    bridge: true,
    parts: Object.keys(b).sort(),
    clerk: await b.tokenCache.getToken("__clerk_client_jwt"),
    other: await b.tokenCache.getToken("hope_anthropic_key"),
    node: typeof require,
    hope: typeof window.hope,
  };
})()`);
check("the bundled preload works in a sandboxed window", got.bridge, true);
check("it carries Clerk's token storage and Google's hand-off, nothing else", got.parts, ["oauthTransport", "tokenCache"]);
check("Clerk's token goes to the guarded store and back", got.clerk, "made-up-client-token");
check("a key that isn't Clerk's is refused, even from Clerk's bridge", got.other, null);
check("no Node and no Hope bridge in the sign-in window", [got.node, got.hope], ["undefined", "undefined"]);
win.destroy();

// The packaged sign-in page, served from hope://renderer (made-up key: every outside request is
// cancelled, so Clerk is never reached).
const ses = session.fromPartition("hope-account-pages-check");
ses.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (_d, cb) => cb({ cancel: true }));
ses.protocol.handle("hope", accountPages({ pages: path.join(root, "dist", "ui"), fapiHost: HOST }));
const status = async (url) => (await ses.fetch(url)).status;
const page = await ses.fetch("hope://renderer/account.html");
check("hope://renderer serves the sign-in page", page.status, 200);
check("…with its policy: Clerk's host for scripts", (page.headers.get("content-security-policy") ?? "").includes(`https://${HOST}`), true);
check("Google's sign-in coming back to / gets the sign-in page", await status("hope://renderer/"), 200);
check(
  "never Hope's own page, nothing outside dist/ui, no other host",
  [await status("hope://renderer/index.html"), await status("hope://renderer/%2e%2e%2f%2e%2e%2fpackage.json"), await status("hope://renderer/..%2Findex.html"), await status("hope://elsewhere/account.html")],
  [404, 404, 404, 404],
);
const pageWin = new BrowserWindow({
  show: false,
  webPreferences: { preload: path.join(root, "dist", "account", "preload.cjs"), partition: "hope-account-pages-check", contextIsolation: true, sandbox: true, nodeIntegration: false },
});
await pageWin.loadURL(`hope://renderer/account.html?pk=${encodeURIComponent(pk("test", `${HOST}$`))}`);
let text = "";
for (let i = 0; i < 50 && !/Loading|Couldn't reach/.test(text); i++) {
  await new Promise((r) => setTimeout(r, 100));
  text = await pageWin.webContents.executeJavaScript("document.body.innerText");
}
check("the sign-in page's own script runs under its policy (Clerk unreachable: loading or can't reach)", /Loading|Couldn't reach/.test(text), true);
check("…and its title", await pageWin.webContents.executeJavaScript("document.title"), "Hope account");
pageWin.destroy();
bridge.cleanup();
fs.writeFileSync(path.join(dir, "result.json"), JSON.stringify({ lines: electronLines, failed }));
app.exit(failed ? 1 : 0);
});
