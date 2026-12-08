// The crew: your agents as little characters on the main screen's edge (ui/src/Crew.tsx draws them;
// crew-place.mjs says where). Who's there and how they look is the page's; this keeps the window:
//
// - Only as big as the characters, and click-through except on them: clicks between and around
//   them go to the app underneath. While Dune Bot clicks, scrolls or drags for an agent it's
//   click-through everywhere (main.mjs counts it as passing in its own-window check, as the card).
// - Never in a picture of the screen an agent takes: hidden meanwhile (whileHidden), on every system.
//   (Content protection would hide it from the user's own recordings too, and macOS ignores it.)
// - Off on Wayland (a window can't place itself at the screen's edge there), in test runs unless
//   the test draws it, and when Settings › Look says so (pref "crew": "right", "left" or "off").
// - Not over full-screen apps (slides, videos, games): macOS keeps it off full-screen Spaces; on
//   Windows main asks the system every second whether one is in front (fullScreenInFront) and hides
//   it meanwhile. Linux isn't asked.

import { placeCrew, slotAt } from "./crew-place.mjs";

/**
 * @param {object} o
 * @param {typeof import("electron").BrowserWindow} o.BrowserWindow
 * @param {Electron.Screen} o.screen
 * @param {Electron.IpcMain} o.ipcMain
 * @param {(hash: string) => string} o.pageUrl
 * @param {object} o.webPreferences
 * @param {(w: Electron.BrowserWindow) => void} o.harden
 * @param {(w: Electron.BrowserWindow, pass: boolean, opts: object, env: object) => void} o.passClicks
 * @param {string} o.platform
 * @param {boolean} o.wayland
 * @param {boolean} o.snapshot a hidden-window run: the window is never shown
 * @param {(...a: any[]) => void} o.log
 * @param {(id: string | null) => void} o.open opens an agent in Agents (null: the list)
 * @param {number} [o.hideMs] after hiding for a picture, a moment for the screen to lose it
 * @param {number} [o.pollMs] Linux (X11): how often the pointer is looked for over a character
 * @param {() => boolean} [o.fullScreenInFront] Windows: a full-screen app or presentation is in front
 * @param {number} [o.coverMs] Windows: how often that's asked while it's on
 */
export function createCrew({ BrowserWindow, screen, ipcMain, pageUrl, webPreferences, harden, passClicks, platform, wayland, snapshot, log, open, hideMs = 90, pollMs = 120, fullScreenInFront, coverMs = 1000 }) {
  let win = null;
  let edge = "off";
  let count = 0;
  let more = false;
  let wide = false;
  let rest = false; // the first one is the main agent, idle: drawn small
  let covered = false; // Windows: a full-screen app is in front
  let coverPoll = null;
  const watchesFullScreen = platform === "win32" && typeof fullScreenInFront === "function";
  let wantsMouse = false; // the pointer is on a character (the page says so)
  let busy = 0; // Dune Bot is using the mouse for an agent
  let holds = 0; // pictures being taken
  let overSlot = false; // Linux (X11): the pointer is on a character (main looked)
  let poll = null;
  // A click-through window hears no pointer on Linux (Electron forwards it on macOS and Windows only):
  // there, main looks where the pointer is and lets the window take clicks over a character.
  const looksForPointer = platform === "linux" && !wayland;
  const mine = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents;

  let watching = false;
  function ensure() {
    if (win && !win.isDestroyed()) return win;
    // Screens added, removed or rearranged: back on the main one's edge. (Electron's screen can't
    // be used before the app is ready; the window is only made after.)
    if (!watching) {
      watching = true;
      for (const ev of ["display-metrics-changed", "display-added", "display-removed"]) screen.on(ev, () => sync());
    }
    const mac = platform === "darwin";
    const b = bounds();
    win = new BrowserWindow({
      ...b,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false, // the characters draw their own
      alwaysOnTop: true,
      focusable: false,
      acceptFirstMouse: true, // a click on a character works without first activating Dune Bot
      ...(mac ? { type: "panel" } : {}),
      webPreferences: { ...webPreferences, backgroundThrottling: false },
    });
    if (mac) {
      win.setAlwaysOnTop(true, "floating");
      // Every desktop, but not full-screen apps' own Spaces (slides, videos, games).
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false, skipTransformProcessType: true });
    }
    applyMouse();
    harden(win);
    win.webContents.on("did-finish-load", () => win?.webContents.send("crew:edge", edge === "left" ? "left" : "right"));
    win.loadURL(pageUrl("crew"));
    return win;
  }

  function bounds() {
    const wa = screen.getPrimaryDisplay().workArea;
    return placeCrew(wa, count, more, edge === "left" ? "left" : "right", wide);
  }

  /** Shown while it's on, has someone to show, no picture is being taken and no full-screen app is in front. */
  function sync() {
    if (!win || win.isDestroyed()) return;
    win.setBounds(bounds());
    if (snapshot) return; // a test draws it hidden
    const wanted = edge !== "off" && count > 0;
    if (watchesFullScreen && wanted && !coverPoll) coverPoll = setInterval(lookForFullScreen, coverMs);
    if (coverPoll && !wanted) {
      clearInterval(coverPoll);
      coverPoll = null;
      covered = false;
    }
    const show = wanted && !holds && !covered;
    if (show && !win.isVisible()) win.showInactive();
    if (!show && win.isVisible()) win.hide();
    if (looksForPointer && show && !poll) poll = setInterval(lookForPointer, pollMs);
    if (poll && !show) {
      clearInterval(poll);
      poll = null;
      overSlot = false;
      applyMouse();
    }
  }

  /** Windows: hidden while a full-screen app or presentation is in front, back after. */
  function lookForFullScreen() {
    let now = false;
    try {
      now = !!fullScreenInFront();
    } catch {
      now = false; // can't tell: shown, as without the question
    }
    if (now === covered) return;
    covered = now;
    sync();
  }

  /** Linux (X11): whether the pointer is on a character now; the window takes clicks while it is. */
  function lookForPointer() {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    // Resting, it's small, but pointed at (a name shown) it's grown to full size: its whole slot counts.
    const on = slotAt(win.getBounds(), screen.getCursorScreenPoint(), count, more, edge === "left" ? "left" : "right", rest && !wide) !== null;
    if (on === overSlot) return;
    overSlot = on;
    applyMouse();
  }

  function applyMouse() {
    if (!win || win.isDestroyed()) return;
    // (Linux: only where main saw the pointer; the page's own word could outlast the pointer there.)
    const taking = looksForPointer ? overSlot : wantsMouse;
    passClicks(win, !(taking && !busy), { forward: true }, { wayland });
  }

  ipcMain.on("crew:size", (e, n, m, w, r) => {
    if (!mine(e)) return;
    count = Math.max(0, Number(n) || 0);
    more = !!m;
    wide = !!w;
    rest = !!r;
    sync();
  });
  ipcMain.on("crew:mouse", (e, on) => {
    if (!mine(e)) return;
    wantsMouse = !!on;
    applyMouse();
  });
  ipcMain.on("crew:open", (e, id) => {
    if (!mine(e)) return;
    open(typeof id === "string" && id ? id : null);
  });

  return {
    /** Settings › Look: "right", "left" or "off" (Wayland: always off). */
    setEdge(value) {
      const next = wayland ? "off" : value === "left" ? "left" : value === "off" ? "off" : "right";
      if (next === edge && win) return;
      edge = next;
      log(`crew: ${edge === "off" ? "off" : `on the ${edge} edge`}`);
      if (edge === "off") return sync(); // hidden, and no longer looking for the pointer
      ensure();
      win.webContents.send("crew:edge", edge);
      sync();
    },
    /** Dune Bot is using the mouse for an agent (`on`), or done: click-through meanwhile. */
    pointerBusy(on) {
      busy = Math.max(0, busy + (on ? 1 : -1));
      applyMouse();
    },
    /** Takes a picture of the screen without the crew in it: hidden meanwhile, back after. */
    async whileHidden(take) {
      const wasShown = !!win && !win.isDestroyed() && win.isVisible();
      if (!wasShown) return take();
      holds++;
      sync();
      await new Promise((r) => setTimeout(r, hideMs));
      try {
        return await take();
      } finally {
        holds--;
        sync();
      }
    },
    /** Linux (X11): one look for the pointer (it's done every `pollMs` while shown). */
    lookForPointer,
    /** Windows: one look for a full-screen app (it's done every `coverMs` while on). */
    lookForFullScreen,
    /** Whether `w` is the crew's window. */
    is: (w) => !!win && w === win,
    /** The window (made, hidden, if there's none yet): the snapshot suite draws it. */
    window() {
      if (edge === "off") edge = "right";
      return ensure();
    },
  };
}
