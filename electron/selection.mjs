// The text the user has selected, for the core's read_selection (core/src/tools/selection.rs): the
// app answers the core's `selection.request` with what this returns. main.mjs uses it, and so does
// scripts/check_selection_live.mjs on CI's machines (never a person's computer).
//
// - macOS and Windows: the addon (native/src/selection.rs) reads the focused field's selection through
//   Accessibility or UI Automation, and the app's name. Never a password field, and nothing when the
//   system can't say whether the field is one.
// - Linux: the addon asks AT-SPI first (the focused field, and whether it's a password field). When
//   AT-SPI has nothing to say, the PRIMARY selection: the text last highlighted in any app. GTK, Qt,
//   Chromium and Firefox put only dots (or nothing) there from a password field; the core refuses
//   dots. On Wayland, PRIMARY reaches only the app with the keyboard, so nothing there is "unknown".
//
// Nothing is pressed: no ⌘C or Ctrl+C (the user's clipboard stays as it was).

/** A little over the core's 20,000, so it can tell the agent the text was cut. */
export const MAX = 24_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} h
 * @param {any} h.addon the native addon (selectedText), or null (snapshots, or it didn't load)
 * @param {{ selection?: { readText: () => Promise<string> } }} [h.clipboard] Electron's clipboard: on Linux
 *   (Electron 45) `clipboard.selection` is PRIMARY, read asynchronously like the W3C clipboard
 * @param {string} [h.platform]
 * @param {boolean} [h.wayland]
 */
export function createSelection(h) {
  const platform = h.platform ?? process.platform;

  async function fromAddon() {
    if (typeof h.addon?.selectedText !== "function") return null;
    // A hung app can hold the system's answer; the core waits 15 s in all.
    const raw = await Promise.race([h.addon.selectedText(MAX), sleep(8000).then(() => null)]);
    if (raw == null) return { status: "error", error: "the system didn't answer in time" };
    try {
      return JSON.parse(raw);
    } catch {
      return { status: "error", error: "the system's answer couldn't be read" };
    }
  }

  async function read() {
    let a = await fromAddon();
    // Dune Bot's bar may still be closing (the keyboard goes back to the user's app): once more.
    if (a?.status === "own") {
      await sleep(400);
      a = await fromAddon();
    }
    if (platform !== "linux") return a ?? { status: "unsupported" };
    // AT-SPI's answer, when it had one: a selection, a password field, or one it couldn't vouch for.
    if (a && a.status !== "none") return a;
    let text = "";
    try {
      const got = await h.clipboard?.selection?.readText();
      text = typeof got === "string" ? got : "";
    } catch {
      text = "";
    }
    if (text.trim()) return { status: "ok", text: text.slice(0, MAX), length: text.length, source: "primary" };
    if (h.wayland) return { status: "unknown" };
    return { status: "empty", ...(a?.app ? { app: a.app } : {}) };
  }

  return { read };
}

/** The app log's line for an answer: what came back and how long, never the text. */
export function logLine(answer) {
  const n = answer.text ? `, ${answer.length ?? answer.text.length}${answer.more ? "+" : ""} characters` : "";
  return `selection: ${answer.status}${n}${answer.source ? ` (${answer.source})` : ""}`;
}
