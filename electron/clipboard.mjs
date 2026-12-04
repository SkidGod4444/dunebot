// The clipboard, for the core's read_clipboard and write_clipboard (core/src/tools/clipboard.rs).
// Electron's own clipboard (Electron 45: async, W3C-shaped) on macOS, Windows and Linux (X11 and
// Wayland), handed in so scripts/check_clipboard.mjs can hand in a fake with made-up content. Read
// here, in the app, so a Mac's "paste from other apps" prompt, if macOS shows one, names Dunebot.
//
// What leaves: the text (at most MAX_TEXT characters, and how many there are in all); or only the
// kind and size of an image or of files; or that a password manager marked it hidden, checked
// before any text is read, and again after, so nothing hidden leaves even if the clipboard changed
// in between. If that check can't be made (no list of what's on the clipboard, an error), nothing
// is read: "unchecked", with why. The core decides whether it may be read at all, and fences the
// text as data. The log gets kinds and lengths only (`logLine`).

/** The most text handed to the core (characters); it says when it was cut. */
export const MAX_TEXT = 20_000;

/** A platform format, as Electron's clipboard names one with no standard MIME type. */
const raw = (name) => `electron application/osclipboard;format="${name}"`;

/** Password managers' marks. Each system has its own; a mark from another system is never there. */
// macOS (nspasteboard.org's convention: 1Password, Bitwarden, KeePassXC, Strongbox…).
const MAC_HIDDEN = [raw("org.nspasteboard.ConcealedType"), raw("org.nspasteboard.TransientType")];
// Windows (Microsoft's clipboard formats): kept from monitors, or (a DWORD 0) from history or cloud sync.
const WIN_EXCLUDE = raw("ExcludeClipboardContentFromMonitorProcessing");
const WIN_ZERO = [raw("CanIncludeInClipboardHistory"), raw("CanUploadToCloudClipboard")];
// Linux (KDE's convention, which KeePassXC also sets): the value "secret".
const KDE_HINT = raw("x-kde-passwordManagerHint");

/** What's on the clipboard now: one item with its types (Electron's read() gives exactly one). No
 *  list means the hidden marks can't be checked: it throws, and nothing is read. */
async function current(cb) {
  const items = await cb.read();
  const item = Array.isArray(items) ? items[0] : null;
  if (!item || !Array.isArray(item.types) || typeof item.getType !== "function") throw new Error("the clipboard gave no list of what's on it");
  return item;
}

/** The marks couldn't be checked: refuse, saying why (an API's words, never what's on the clipboard). */
const unchecked = (e) => ({ status: "unchecked", error: String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160) });

async function bytes(item, type) {
  try {
    return new Uint8Array(await (await item.getType(type)).arrayBuffer());
  } catch {
    return null;
  }
}

/** Whether a password manager marked it hidden. A mark whose value can't be read counts as hidden, and so
 *  does KDE's hint with no value: an app that can't hand it over (GTK 4 offers types without a "/" but
 *  sends them empty, seen on GNOME) may still have meant "secret". */
export async function isHidden(item) {
  const types = item.types;
  if (MAC_HIDDEN.some((t) => types.includes(t)) || types.includes(WIN_EXCLUDE)) return true;
  for (const t of WIN_ZERO) {
    if (!types.includes(t)) continue;
    const b = await bytes(item, t);
    if (!b || b.length < 4 || new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true) === 0) return true;
  }
  if (types.includes(KDE_HINT)) {
    const b = await bytes(item, KDE_HINT);
    const value = b && new TextDecoder().decode(b).replace(/\0/g, "").trim().toLowerCase();
    if (!value || value === "secret") return true;
  }
  return false;
}

/** How many files a file manager copied (Electron's text/uri-list is the files' URIs; a web link isn't one). */
function fileCount(b) {
  if (!b) return 0;
  return new TextDecoder()
    .decode(b)
    .split(/\r?\n/)
    .filter((l) => l.trim().toLowerCase().startsWith("file:")).length;
}

/** A PNG's width and height, from its header. */
function pngSize(b) {
  if (!b || b.length < 24 || b[0] !== 0x89 || String.fromCharCode(...b.subarray(12, 16)) !== "IHDR") return {};
  const v = new DataView(b.buffer, b.byteOffset, 24);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** The first `max` characters (code points, as the core counts) and how many there are. */
function clip(text, max) {
  let n = 0;
  let end = text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) i++;
    n++;
    if (n === max) end = i + 1;
  }
  return { text: n > max ? text.slice(0, end) : text, length: n };
}

const same = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);

/** What's on the clipboard, for the core: text, or only what kind it is. */
export async function readClipboard(cb, { max = MAX_TEXT } = {}) {
  let first;
  try {
    first = await current(cb);
    if (await isHidden(first)) return { status: "ok", kind: "hidden" };
  } catch (e) {
    return unchecked(e);
  }
  const types = [...first.types];
  // Files first: a Mac's Finder also puts their names in as text.
  if (types.includes("text/uri-list")) {
    const count = fileCount(await bytes(first, "text/uri-list"));
    if (count > 0) return { status: "ok", kind: "files", count };
  }
  const text = await cb.readText();
  // Checked again before anything leaves: it may have changed (to something hidden) in between.
  try {
    const again = await current(cb);
    if (await isHidden(again)) return { status: "ok", kind: "hidden" };
    if (!same(types, again.types)) return { status: "changed" };
  } catch (e) {
    return unchecked(e);
  }
  // Text with nothing listed: the list didn't show what's there, so neither would a mark.
  if (text && !types.length) return unchecked("the clipboard listed nothing, yet gave text");
  if (text) return { status: "ok", kind: "text", ...clip(text, max) };
  if (types.includes("text/plain")) return { status: "ok", kind: "unreadable" };
  const image = types.includes("image/png") ? "image/png" : types.find((t) => t.startsWith("image/"));
  if (image) return { status: "ok", kind: "image", ...(image === "image/png" ? pngSize(await bytes(first, image)) : {}) };
  return { status: "ok", kind: types.length ? "other" : "empty" };
}

/** Puts text on the clipboard, replacing what's there. */
export async function writeClipboard(cb, text) {
  const s = String(text ?? "");
  await cb.writeText(s);
  return { status: "ok", written: clip(s, Infinity).length };
}

/** The core's `clipboard.request`: { op: "read", max } or { op: "write", text }. */
export async function clipboardAnswer(cb, m) {
  if (m?.op === "write") return writeClipboard(cb, m.text);
  if (m?.op === "read") return readClipboard(cb, { max: Math.min(Number(m.max) || MAX_TEXT, MAX_TEXT) });
  return { status: "error", error: `no such clipboard request: ${String(m?.op).slice(0, 20)}` };
}

/** How Dune Bot runs on a Wayland desktop, from its environment and Electron's --ozone-platform:
 *  null (not Wayland), "native" (a Wayland app: Electron's default there since 38, so Dune Bot's), or
 *  "xwayland" (started with --ozone-platform=x11, or no Wayland session type to pick Wayland by). */
export function waylandKind(env, ozone = "") {
  if (env.XDG_SESSION_TYPE !== "wayland" && !env.WAYLAND_DISPLAY) return null;
  const native = ozone === "wayland" || ((!ozone || ozone === "auto") && env.XDG_SESSION_TYPE === "wayland");
  return native ? "native" : "xwayland";
}

/** Whether a request is left untried on Wayland with no Dune Bot window in front. A native Wayland
 *  app is shown the clipboard only while it's in front: behind, a read gets nothing, or what was
 *  offered when it was last in front (whose list of kinds may lack a password manager's mark, so
 *  the mark couldn't be trusted). And GNOME (mutter) drops a copy from an app that isn't in front,
 *  while Electron still says it copied. Measured on GNOME: wayland/test/clipboard_side.mjs. */
export function waylandRefuses(kind, focused) {
  return kind === "native" && !focused;
}

/** Dune Bot's last copy on native Wayland, which it couldn't confirm took. When the copy is dropped
 *  (no key press or click in its window yet), Chromium still hands that text back to Dune Bot's own
 *  reads, even with its window in front and something else on the clipboard (seen on GNOME). */
let unconfirmedCopy = null;

/** The core's request answered, as main.mjs sends it back (`clipboard.result`), and the log's line
 *  (null: nothing to log). `wayland`: how Dune Bot runs on a Wayland desktop and whether one of its
 *  windows is in front ({ kind: waylandKind(...), focused }), or null elsewhere. */
export async function forCore(cb, m, { wayland = () => null } = {}) {
  const w = wayland();
  // `early`: the user just sent a message from a Dune Bot window that names the clipboard, and the
  // core asks for it now, before the bar closes and another app comes to the front (core/src/tools/
  // clipboard.rs). Only a native Wayland app needs that: anywhere else the agent's own read works
  // later, so nothing is read now.
  if (m?.early && w?.kind !== "native") return { result: { requestId: m?.requestId, status: "skipped" }, line: null };
  let answer;
  if (w && waylandRefuses(w.kind, w.focused)) {
    answer = { status: "unfocused" };
  } else {
    try {
      answer = await clipboardAnswer(cb, m);
    } catch (err) {
      answer = { status: "error", error: String(err?.message ?? err).replace(/\s+/g, " ").slice(0, 200) };
    }
  }
  // Native Wayland, in front: GNOME takes the copy only after a key press or click in a Dune Bot window
  // (Chromium logs "No serial found for selection" and drops it otherwise), and Electron says it copied
  // either way: the core is told it's unconfirmed.
  if (w?.kind === "native" && m?.op === "write" && answer.status === "ok") {
    answer.unsure = true;
    unconfirmedCopy = typeof m.text === "string" ? m.text : null;
  }
  // A read of exactly that text may be Chromium's own copy, not what's on the clipboard: the core refuses it.
  if (w?.kind === "native" && m?.op !== "write" && answer.kind === "text" && unconfirmedCopy !== null && answer.length === clip(unconfirmedCopy, Infinity).length && unconfirmedCopy.startsWith(answer.text ?? "\0")) answer.ownCopy = true;
  const line = logLine(m?.op, answer);
  return { result: { requestId: m?.requestId, ...answer }, line: m?.early ? `${line} (as the message was sent)` : line };
}

/** The log's line: kinds, lengths and counts, never what's on the clipboard. */
export function logLine(op, a) {
  if (a.status !== "ok") return `clipboard: ${op === "write" ? "write" : "read"} ${a.status}`;
  if (op === "write") return `clipboard: wrote ${a.written} characters${a.unsure ? " (unconfirmed: Wayland)" : ""}`;
  if (a.kind === "text") return `clipboard: read ${a.length} characters${a.length > clip(a.text ?? "", Infinity).length ? " (cut)" : ""}`;
  if (a.kind === "files") return `clipboard: ${a.count} files (not read)`;
  return `clipboard: ${a.kind}${a.kind === "hidden" ? " (not read)" : ""}`;
}
