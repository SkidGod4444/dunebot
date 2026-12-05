// The bar's window, as main.mjs makes it (createBar). Kept here so wayland/test/clipboard_side.mjs can
// put the same window in front on GNOME, type a question into it and close it, as the user does.

/** The bar's window, but its size and pages. `mac`: macOS's panel; `shadow`: macOS draws it. */
export function barWindowOptions({ mac = false, shadow = false } = {}) {
  return {
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: shadow, // macOS draws it from the glass's shape (the window is see-through)
    alwaysOnTop: true,
    // macOS: a non-activating panel, so opening it doesn't switch Spaces or leave a full-screen app.
    ...(mac ? { type: "panel" } : {}),
  };
}

/** Closing the bar hides it (⌘W from the app menu's Close, Alt+F4): it's made once and reused, and
 * once destroyed ⌥⌘ had nothing to show. Only quitting closes it. */
export function keepOpen(win, quitting) {
  let ending = false; // Windows: logging off or shutting down, when no before-quit comes
  win.on("session-end", () => (ending = true));
  win.on("close", (e) => {
    if (ending || quitting()) return;
    e.preventDefault();
    win.hide();
  });
}

/** Dune Bot opened again (macOS: from Finder, Spotlight or the Dock, as "activate"): the chats window
 * or setup to the front if one is open, else the bar, as a second launch does elsewhere. */
export function reopen(windows, showBar) {
  const w = windows.find((w) => w && !w.isDestroyed());
  if (!w) return showBar({ focus: true });
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}
