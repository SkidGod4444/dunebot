// The bar's window can't be closed, only hidden (electron/bar-window.mjs keepOpen): ⌘W (the app
// menu's Close, there so the bar gets ⌘C and ⌘V) or Alt+F4 used to destroy it, and then ⌥⌘ threw
// "Object has been destroyed" in Electron's error box. Quitting still closes it.
//   node scripts/check_bar_window.mjs
import { EventEmitter } from "node:events";
import { keepOpen } from "../electron/bar-window.mjs";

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

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
