// macOS: Dune Bot is a menu-bar app (LSUIElement) with a Dock icon only while one of its own
// windows is open (chats and settings, or setup), so it's in the Dock and ⌘-Tab like any app then
// (the user's choice, 2026-12-01). A minimized window still counts: it waits in the Dock. The
// bar, the caption and the pointer's ring aren't followed.

/**
 * @param {{ dock: { show(): unknown, hide(): void }, windows: () => any[], log?: (s: string) => void }} o
 *   `windows()`: the app's own windows now (nulls allowed).
 */
export function dockFollower({ dock, windows, log = () => {} }) {
  let shown = false;
  const live = () => windows().filter((w) => w && !w.isDestroyed());
  function sync() {
    const open = live().some((w) => w.isVisible() || w.isMinimized());
    if (open === shown) return;
    shown = open;
    if (!open) return dock.hide();
    return Promise.resolve(dock.show())
      .then(() => {
        // Becoming a Dock app can send the window behind the app that was in front: bring it back.
        const w = live().find((w) => w.isFocused()) ?? live().find((w) => w.isVisible());
        if (w && !w.isFocused()) w.focus();
      })
      .catch((e) => log(`dock: ${e?.message ?? e}`));
  }
  /** Keeps the Dock icon in step with this window. */
  function follow(w) {
    for (const e of ["show", "hide", "minimize", "restore"]) w.on(e, sync);
    // After the app's own "closed" handler has let go of the window.
    w.on("closed", () => setImmediate(sync));
  }
  return { sync, follow, isShown: () => shown };
}
