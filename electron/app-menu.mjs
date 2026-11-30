// macOS: the menu at the top of the screen while Dune Bot is in front (with its Dock icon, dock.mjs).
// Trimmed from Electron's default: no Reload or Developer Tools (only when run from source), no
// File or Help. Edit stays whole: copy, paste and select-all in every text field come from it.

/**
 * @param {{ name?: string, openSettings: () => void, dev?: boolean }} o
 *   `dev`: run from source (not packaged): Reload and Developer Tools too.
 */
export function appMenuTemplate({ name = "Dune Bot", openSettings, dev = false }) {
  return [
    {
      label: name,
      submenu: [
        { role: "about", label: `About ${name}` },
        { type: "separator" },
        { label: "Settings…", accelerator: "Command+,", click: () => openSettings() },
        { type: "separator" },
        { role: "hide", label: `Hide ${name}` },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit", label: `Quit ${name}` },
      ],
    },
    { role: "editMenu" },
    ...(dev ? [{ label: "Develop", submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }] }] : []),
    {
      label: "Window",
      role: "window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }, { type: "separator" }, { role: "front" }],
    },
  ];
}
