import { app, BrowserWindow, net, safeStorage, session, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ACCOUNT_HOST, ACCOUNT_PAGE, ACCOUNT_SCHEME, accountConfig, accountCsp } from "./account-config.mjs";
import { clerkStorage } from "./account-store.mjs";
import { clerkSession, signInWatch, watchedStorage } from "./hope-server.mjs";

// The Hope account window: sign-in with Clerk (which methods show is set on the Clerk instance:
// email code and Google). It is kept apart from the rest of Hope on purpose. Clerk's sign-in screen
// is a script from Clerk's servers, and Hope's own windows run no outside script at all and can
// reach the computer (clicks, typing, Messages, Mail). So this window:
//   - has its own session (cookies, storage, the hope:// pages, its security policy),
//   - has its own preload, which carries only Clerk's bridge (token storage, Google's hand-off),
//   - can't send Hope's messages (its preload has none of them), and the handlers that check a
//     page's origin (main.mjs fromOurPage) refuse it as well,
//   - opens no other window, navigates nowhere, and is granted no permission.

const PARTITION = "persist:hope-account";

/**
 * Serves hope://renderer: the sign-in page and its files from dist/ui, the page with its policy
 * (Clerk's hosts only). Never Hope's own page (index.html), never anything outside dist/ui.
 */
export function accountPages({ pages, fapiHost }) {
  const notFound = () => new Response(null, { status: 404 });
  return async (request) => {
    let url, rel;
    try {
      url = new URL(request.url);
      // Google's sign-in comes back to "/": that is the sign-in page too.
      rel = url.pathname === "/" ? ACCOUNT_PAGE : decodeURIComponent(url.pathname.slice(1));
    } catch {
      return notFound();
    }
    if (url.host !== ACCOUNT_HOST) return notFound();
    const file = path.resolve(pages, rel);
    if (!file.startsWith(pages + path.sep) || path.basename(file) === "index.html" || !fs.existsSync(file)) return notFound();
    const res = await net.fetch(pathToFileURL(file).href);
    if (!res.ok || !file.endsWith(".html")) return res;
    const headers = new Headers(res.headers);
    headers.set("Content-Security-Policy", accountCsp(fapiHost));
    return new Response(res.body, { status: res.status, headers });
  };
}

/**
 * Called before the app is ready (Clerk registers the hope:// scheme then). Null when sign-in is
 * off: no publishable key, the bundle not built, or a run that has no page origin Clerk accepts.
 */
export async function setupAccount({ root, devUrl, log, windowIcon, snapshot, selfcheck, onClosed, onSignInChange }) {
  if (snapshot) return null;
  const buildFile = path.join(root, "dist", "account", "config.json");
  const config = accountConfig(process.env, fs.existsSync(buildFile) ? fs.readFileSync(buildFile, "utf8") : "");
  if (!config) return null;
  const bridgeFile = path.join(root, "dist", "account", "bridge.mjs");
  const preloadFile = path.join(root, "dist", "account", "preload.cjs");
  if (!fs.existsSync(bridgeFile) || !fs.existsSync(preloadFile)) {
    log("sign-in: off (dist/account isn't built: bun run account)");
    return null;
  }
  let createClerkBridge;
  try {
    ({ createClerkBridge } = await import(pathToFileURL(bridgeFile).href));
  } catch (e) {
    log(`sign-in: off (Clerk's bridge didn't load: ${e?.name ?? "error"})`);
    return null;
  }
  // A self-check proves the bundle loads in the packaged app, and changes nothing on the system.
  if (selfcheck) return { selfcheck: `bridge loaded (${config.publishableKey.slice(0, 8)}…)` };

  // Packaged: the page comes from hope://renderer, and Google's sign-in comes back to it as a deep
  // link. Development: from the dev server, email codes only (Clerk can't hand Google's sign-in back
  // to a development run, and registering hope:// from one would point it at the dev Electron).
  const packaged = app.isPackaged && !devUrl;
  if (!packaged && !devUrl) {
    log("sign-in: off (needs the dev server, bun run dev, or a packaged build)");
    return null;
  }
  // One store for the sign-in window and for the session tokens main mints (hope-server.mjs): Clerk
  // rotates the client's token, and a second copy would keep the old one.
  const storage = clerkStorage({ file: path.join(app.getPath("userData"), "account", "clerk-session.json"), safeStorage });
  const tokens = clerkSession({ storage, fapiHost: config.fapiHost });
  createClerkBridge({
    // The window's own writes: a sign-in or sign-out there is heard while it's still open.
    storage: watchedStorage(storage, signInWatch(tokens, () => onSignInChange?.())),
    ...(packaged ? { renderer: { scheme: ACCOUNT_SCHEME, host: ACCOUNT_HOST } } : {}),
    // Hope holds the single-instance lock itself (main.mjs); a Google sign-in coming back as a
    // second launch reaches Clerk through it.
    manageSingleInstanceLock: false,
  });
  const pageUrl = packaged
    ? `${ACCOUNT_SCHEME}://${ACCOUNT_HOST}/${ACCOUNT_PAGE}`
    : new URL(ACCOUNT_PAGE, devUrl.endsWith("/") ? devUrl : `${devUrl}/`).href;
  const pageOrigin = new URL(pageUrl).origin;

  app.whenReady().then(() => {
    const ses = session.fromPartition(PARTITION);
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    if (!packaged) return;
    ses.protocol.handle(ACCOUNT_SCHEME, accountPages({ pages: path.join(root, "dist", "ui"), fapiHost: config.fapiHost }));
  });

  let win = null;
  function open() {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return;
    }
    win = new BrowserWindow({
      width: 440,
      height: 660,
      show: false,
      title: "Hope account",
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      ...windowIcon,
      webPreferences: {
        preload: preloadFile,
        partition: PARTITION,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    });
    const w = win;
    // Links on Clerk's screen (terms, "secured by Clerk") open in the browser; nothing opens here.
    w.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
      return { action: "deny" };
    });
    w.webContents.on("will-navigate", (e, url) => {
      let origin = "";
      try {
        origin = new URL(url).origin;
      } catch {}
      if (origin === pageOrigin) return;
      e.preventDefault();
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
    });
    w.webContents.on("will-attach-webview", (e) => e.preventDefault());
    w.once("ready-to-show", () => {
      w.show();
      w.focus();
    });
    w.on("closed", () => {
      if (win === w) win = null;
      // Signed in or out there: the next session token is minted afresh.
      tokens.forget();
      onClosed?.();
    });
    // The publishable key isn't secret; the page reads it from its address.
    w.loadURL(`${pageUrl}?pk=${encodeURIComponent(config.publishableKey)}`);
    log(`sign-in: window opened (${packaged ? "packaged" : "dev server"})`);
  }

  log(`sign-in: on (${config.fapiHost}, ${packaged ? "email code + Google" : "dev: email code only"})`);
  return { open, packaged, tokens, isWindow: (contents) => !!win && !win.isDestroyed() && contents === win.webContents };
}
