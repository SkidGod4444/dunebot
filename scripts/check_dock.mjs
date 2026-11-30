// The Dock icon (electron/dock.mjs) follows Dune Bot's own windows, with stand-in windows and Dock:
// shown while one is open or minimized, hidden when the last one hides or closes, and the window
// brought back in front after the icon appears. And the menu at the top then (electron/app-menu.mjs):
// trimmed, but with Edit whole, Settings on ⌘, and Close on ⌘W.
//   node scripts/check_dock.mjs
import { EventEmitter } from "node:events";
import { dockFollower } from "../electron/dock.mjs";
import { appMenuTemplate } from "../electron/app-menu.mjs";

let failed = 0;
const check = (name, ok, got) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
};
const tick = () => new Promise((r) => setImmediate(r));

class Win extends EventEmitter {
  visible = false; minimized = false; destroyed = false; focused = false; focusCalls = 0;
  isVisible() { return this.visible && !this.minimized; }
  isMinimized() { return this.minimized; }
  isDestroyed() { return this.destroyed; }
  isFocused() { return this.focused; }
  focus() { this.focusCalls++; this.focused = true; }
  show() { this.visible = true; this.emit("show"); }
  hide() { this.visible = false; this.focused = false; this.emit("hide"); }
  minimize() { this.minimized = true; this.focused = false; this.emit("minimize"); }
  restore() { this.minimized = false; this.emit("restore"); }
  close() { this.visible = false; this.destroyed = true; this.emit("closed"); }
}
const calls = [];
const dock = { show: async () => calls.push("show"), hide: () => calls.push("hide") };
let main = null, setup = null;
const d = dockFollower({ dock, windows: () => [main, setup] });

main = new Win();
d.follow(main);
await tick();
check("no window shown yet: no Dock icon", calls.length === 0 && !d.isShown(), calls);
main.show();
await tick();
check("the chats window opens: the icon shows", calls.join() === "show" && d.isShown(), calls);
check("and the window is brought back in front", main.focusCalls === 1, main.focusCalls);
main.minimize();
await tick();
check("minimized: the icon stays (the window waits in the Dock)", calls.join() === "show", calls);
main.restore();
setup = new Win();
d.follow(setup);
setup.show();
await tick();
check("a second window: no second show", calls.join() === "show", calls);
main.hide();
main.close();
main = null;
await tick();
check("one of two closes: the icon stays", calls.join() === "show", calls);
setup.close();
setup = null;
await tick();
await tick();
check("the last one closes: the icon goes", calls.join() === "show,hide" && !d.isShown(), calls);
main = new Win();
d.follow(main);
main.show();
await tick();
main.hide();
await tick();
check("shown, then hidden (not closed): shown and gone again", calls.join() === "show,hide,show,hide", calls);

// The menu.
const roles = (t) => t.flatMap((m) => [m.role, ...(m.submenu ?? []).flatMap((i) => [i.role, ...(i.submenu ?? []).map((j) => j.role)])]).filter(Boolean);
let opened = 0;
const shipped = appMenuTemplate({ openSettings: () => opened++ });
const fromSource = appMenuTemplate({ openSettings: () => {}, dev: true });
check("packaged: no Reload or Developer Tools", !roles(shipped).some((r) => ["reload", "forceReload", "toggleDevTools"].includes(r)), roles(shipped));
check("run from source: they're there", ["reload", "toggleDevTools"].every((r) => roles(fromSource).includes(r)), roles(fromSource));
check("Edit whole (copy and paste in text fields), Hide, Quit, Close, Minimize", ["editMenu", "hide", "quit", "close", "minimize"].every((r) => roles(shipped).includes(r)), roles(shipped));
check("no File, View or Help menus", shipped.map((m) => m.label ?? m.role).join() === "Dune Bot,editMenu,Window", shipped.map((m) => m.label ?? m.role));
const settings = shipped[0].submenu.find((i) => i.label === "Settings…");
settings?.click();
check("Settings… on ⌘, opens Settings", settings?.accelerator === "Command+," && opened === 1, settings);

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
