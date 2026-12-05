// The bar's window can't be closed, only hidden (electron/bar-window.mjs keepOpen): ⌘W (the app
// menu's Close, there so the bar gets ⌘C and ⌘V) or Alt+F4 used to destroy it, and then ⌥⌘ threw
// "Object has been destroyed" in Electron's error box. Quitting still closes it.
//   node scripts/check_bar_window.mjs
import { EventEmitter } from "node:events";
import { keepOpen, reopen } from "../electron/bar-window.mjs";

let failed = 0;
const ok = (cond, what) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) failed++;
};

function fakeWin() {
  const w = new EventEmitter();
  w.hidden = 0;
  w.hide = () => w.hidden++;
  return w;
}
const close = (w) => {
  const e = { prevented: false, preventDefault() { this.prevented = true; } };
  w.emit("close", e);
  return e;
};

{
  let quitting = false;
  const w = fakeWin();
  keepOpen(w, () => quitting);
  const e = close(w);
  ok(e.prevented && w.hidden === 1, `⌘W on the bar hides it, the window stays (prevented ${e.prevented}, hidden ${w.hidden})`);
  quitting = true;
  const q = close(w);
  ok(!q.prevented && w.hidden === 1, "quitting closes it");
}

// Windows: logging off or shutting down says "session-end", and no before-quit comes, so quitting
// stays false. A kept-open bar must not stand in the way.
{
  const w = fakeWin();
  keepOpen(w, () => false);
  w.emit("session-end");
  const e = close(w);
  ok(!e.prevented && w.hidden === 0, `logging off (Windows) closes it (prevented ${e.prevented})`);
}

// Opened again from Finder, Spotlight or the Dock (macOS says "activate", never "second-instance"):
// the chats window or setup comes to the front if one is open; otherwise the bar opens, as a second
// launch does on Windows and Linux. It used to do nothing.
{
  const bars = [];
  const win = () => {
    const w = { shown: 0, focused: 0, restored: 0, minimized: true, isDestroyed: () => false, isMinimized: () => w.minimized };
    w.show = () => w.shown++;
    w.focus = () => w.focused++;
    w.restore = () => ((w.restored++), (w.minimized = false));
    return w;
  };
  reopen([null, null], (o) => bars.push(o));
  ok(bars.length === 1 && bars[0].focus === true, `opened again with no window open: the bar opens (${JSON.stringify(bars)})`);
  const chats = win();
  reopen([chats, null], (o) => bars.push(o));
  ok(bars.length === 1 && chats.shown === 1 && chats.focused === 1 && chats.restored === 1, "with the chats window open: it comes to the front, no bar");
  const gone = { isDestroyed: () => true };
  reopen([gone, null], (o) => bars.push(o));
  ok(bars.length === 2, "a closed window doesn't count");
}

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
