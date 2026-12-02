// The app's side of the selected text (electron/selection.mjs), with a fake addon and a fake
// clipboard shaped like Electron 45's (never the real ones): the addon's answer passed on; Dune Bot
// in front, asked once more; no addon; Linux's AT-SPI first, then PRIMARY (`clipboard.selection`,
// read asynchronously, as Electron 45 has it); a password field or one AT-SPI can't vouch for never
// falls back to PRIMARY; Wayland's nothing is "unknown"; a broken answer is an error, never a crash;
// and log lines with no selected text in them.
//   node scripts/check_selection.mjs
import { createSelection, logLine, MAX } from "../electron/selection.mjs";

let failed = 0;
const check = (name, ok, got) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)?.slice(0, 300)}`}`);
  if (!ok) failed++;
};

const WORDS = "made-up selected words";
/** The addon: its answers in turn (JSON text, as native/src/selection.rs gives them). */
const addon = (...answers) => ({
  calls: 0,
  async selectedText(max) {
    this.max = max;
    return JSON.stringify(answers[Math.min(this.calls++, answers.length - 1)]);
  },
});
/** Electron 45's clipboard on Linux: `selection` is PRIMARY, and its readText() is a promise. Nothing
 *  else of it may be touched (the user's own clipboard). */
const clipboard = (primary) => {
  const cb = {
    primaryReads: 0,
    selection: {
      async readText() {
        cb.primaryReads++;
        return primary;
      },
    },
    readText() {
      throw new Error("the user's own clipboard was read");
    },
  };
  return cb;
};
const read = (h) => createSelection(h).read();

let r = await read({ addon: addon({ status: "ok", text: WORDS, app: "Notes", length: WORDS.length }), platform: "darwin" });
check("macOS: the addon's answer, as it is", r.status === "ok" && r.text === WORDS && r.app === "Notes", r);
const a = addon({ status: "ok", text: "x", app: "y" });
await read({ addon: a, platform: "win32" });
check(`asks the addon for a little over the core's 20,000 (${MAX})`, a.max === MAX && MAX > 20_000, a.max);
const own = addon({ status: "own" }, { status: "ok", text: WORDS, app: "WINWORD" });
r = await read({ addon: own, platform: "win32" });
check("Dune Bot in front (the bar closing): asked once more", own.calls === 2 && r.text === WORDS, r);
r = await read({ addon: null, platform: "win32" });
check("no addon: unsupported", r.status === "unsupported", r);
r = await read({ addon: addon({ status: "password", app: "KeePass" }), platform: "win32" });
check("a password field: refused, no text", r.status === "password" && r.text === undefined, r);

// Linux.
let cb = clipboard(WORDS);
r = await read({ addon: addon({ status: "none" }), clipboard: cb, platform: "linux" });
check("Linux, AT-SPI has nothing: PRIMARY, read through clipboard.selection (a promise)", r.status === "ok" && r.text === WORDS && r.length === WORDS.length && r.source === "primary" && cb.primaryReads === 1, r);
cb = clipboard(WORDS);
r = await read({ addon: addon({ status: "ok", text: "from AT-SPI", app: "gedit", length: 11 }), clipboard: cb, platform: "linux" });
check("Linux, AT-SPI's selection: PRIMARY isn't read", r.text === "from AT-SPI" && cb.primaryReads === 0, r);
for (const status of ["password", "unchecked"]) {
  cb = clipboard(WORDS);
  r = await read({ addon: addon({ status, app: "gedit" }), clipboard: cb, platform: "linux" });
  check(`Linux, AT-SPI says ${status}: refused, PRIMARY never read`, r.status === status && cb.primaryReads === 0 && r.text === undefined, r);
}
cb = clipboard("x".repeat(MAX + 500));
r = await read({ addon: addon({ status: "none" }), clipboard: cb, platform: "linux" });
check("Linux, a very long PRIMARY: cut, with its whole length", r.text?.length === MAX && r.length === MAX + 500, { len: r.text?.length, length: r.length });
r = await read({ addon: addon({ status: "none", app: "gedit" }), clipboard: clipboard("  \n"), platform: "linux" });
check("Linux X11, nothing in PRIMARY: empty, with the app AT-SPI named", r.status === "empty" && r.app === "gedit", r);
r = await read({ addon: addon({ status: "none" }), clipboard: clipboard(""), platform: "linux", wayland: true });
check("Linux Wayland, nothing in PRIMARY: unknown", r.status === "unknown", r);
r = await read({ addon: null, clipboard: clipboard(WORDS), platform: "linux" });
check("Linux, no addon: PRIMARY still", r.text === WORDS && r.source === "primary", r);
// Shapes that aren't text: never a crash ("text.trim is not a function", CI's first run).
for (const [what, sel] of [
  ["no clipboard.selection (not Linux's Electron)", undefined],
  ["readText gives no string", { readText: async () => ({ not: "text" }) }],
  ["readText fails", { readText: async () => Promise.reject(new Error("no display")) }],
]) {
  r = await read({ addon: addon({ status: "none" }), clipboard: { selection: sel }, platform: "linux" });
  check(`Linux, ${what}: empty, not an error`, r.status === "empty", r);
}
r = await read({ addon: { selectedText: async () => "{not json" }, platform: "win32" });
check("an answer that isn't JSON: an error, said plainly", r.status === "error" && /couldn't be read/.test(r.error), r);

// The log: status and length only.
const line = logLine({ status: "ok", text: WORDS, length: 22, source: "primary" });
check("log line: status and length, never the text", line === "selection: ok, 22 characters (primary)" && !line.includes("made-up"), line);
check("log line: cut on Windows shows '+'", logLine({ status: "ok", text: "abc", more: true }) === "selection: ok, 3+ characters", logLine({ status: "ok", text: "abc", more: true }));
check("log line: a refusal", logLine({ status: "password", app: "KeePass" }) === "selection: password", logLine({ status: "password" }));

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
