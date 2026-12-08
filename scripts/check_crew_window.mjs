// The crew's window (electron/crew.mjs), with a stand-in Electron: shown only while it's on and has
// someone to show, hidden for every picture an agent takes, click-through but for the characters
// (and everywhere while Dune Bot uses the mouse for an agent), never on Wayland, and only its own page
// may move it. `node scripts/check_crew_window.mjs`
import { createCrew } from "../electron/crew.mjs";
import { placeCrew } from "../electron/crew-place.mjs";

let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failed++;
};

function rig({ wayland = false, platform = "darwin", fullScreen } = {}) {
  const handlers = new Map();
  const ipcMain = { on: (ch, fn) => handlers.set(ch, fn) };
  const wa = { x: 0, y: 25, width: 1440, height: 875 };
  const pointer = { x: 0, y: 0 };
  const screen = { getPrimaryDisplay: () => ({ workArea: wa }), getCursorScreenPoint: () => pointer, on() {} };
  const made = [];
  class BrowserWindow {
    constructor(o) {
      this.o = o;
      this.visible = false;
      this.bounds = { x: o.x, y: o.y, width: o.width, height: o.height };
      this.sent = [];
      this.webContents = { send: (ch, v) => this.sent.push([ch, v]), on() {} };
      made.push(this);
    }
    isDestroyed() { return false; }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    setBounds(b) { this.bounds = b; }
    getBounds() { return this.bounds; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces(on, o) { this.spaces = [on, o]; }
    loadURL(u) { this.url = u; }
  }
  const passes = [];
  const opened = [];
  const crew = createCrew({
    BrowserWindow, screen, ipcMain, pageUrl: (h) => `page#${h}`, webPreferences: {}, harden() {},
    passClicks: (w, pass) => passes.push(pass), platform, wayland, snapshot: false, log() {},
    open: (id) => opened.push(id), hideMs: 1, pollMs: 60_000, coverMs: 60_000, fullScreenInFront: fullScreen,
  });
  const win = () => made.at(-1);
  const fromPage = (ch, ...a) => handlers.get(ch)({ sender: win().webContents }, ...a);
  const fromElsewhere = (ch, ...a) => handlers.get(ch)({ sender: {} }, ...a);
  return { crew, win, made, passes, opened, fromPage, fromElsewhere, wa, pointer };
}

{
  const r = rig();
  r.crew.setEdge("right");
  check("on: a window, made hidden, nobody to show yet", [r.made.length, r.win().isVisible(), r.win().o.focusable, r.win().url], [1, false, false, "page#crew"]);
  r.fromPage("crew:size", 2, false, false);
  check("two characters: shown, at their size on the right edge", [r.win().isVisible(), r.win().bounds], [true, placeCrew(r.wa, 2, false, "right", false)]);
  r.fromElsewhere("crew:size", 5, true, true);
  check("another page can't move or size it", r.win().bounds, placeCrew(r.wa, 2, false, "right", false));
  check("click-through to start with", r.passes.at(-1), true);
  r.fromPage("crew:mouse", true);
  check("the pointer on a character: takes clicks", r.passes.at(-1), false);
  r.crew.pointerBusy(true);
  check("Dune Bot clicking for an agent: click-through", r.passes.at(-1), true);
  r.crew.pointerBusy(false);
  check("and back after", r.passes.at(-1), false);
  r.fromPage("crew:mouse", false);
  r.fromPage("crew:open", "abc");
  r.fromPage("crew:open", 42);
  check("a click opens that agent (anything else: the list)", r.opened, ["abc", null]);

  let during = null;
  const shot = await r.crew.whileHidden(async () => {
    during = r.win().isVisible();
    return "picture";
  });
  check("hidden while a picture is taken, back after", [during, shot, r.win().isVisible()], [false, "picture", true]);

  r.crew.setEdge("left");
  check("the left edge", [r.win().bounds.x, r.win().sent.at(-1)], [r.wa.x + 4, ["crew:edge", "left"]]);
  r.fromPage("crew:size", 0, false, false);
  check("nobody to show: hidden", r.win().isVisible(), false);
  r.fromPage("crew:size", 1, false, false);
  r.crew.setEdge("off");
  check("off: hidden", r.win().isVisible(), false);
  let shown = null;
  await r.crew.whileHidden(async () => (shown = r.win().isVisible()));
  check("off: a picture doesn't bring it back", [shown, r.win().isVisible()], [false, false]);
}
{
  const r = rig({ wayland: true });
  r.crew.setEdge("right");
  check("Wayland: never made (a window can't place itself at the edge there)", r.made.length, 0);
  check("Wayland: a picture is taken as usual", await r.crew.whileHidden(async () => "picture"), "picture");
}

{
  // Linux on X11: no pointer reaches a click-through window, so main looks where it is.
  const r = rig({ platform: "linux" });
  r.crew.setEdge("right");
  r.fromPage("crew:size", 2, false, false);
  const b = r.win().bounds;
  Object.assign(r.pointer, { x: b.x + b.width - 8 - 24, y: b.y + 8 + 24 });
  r.crew.lookForPointer();
  check("X11: the pointer on a character, the window takes clicks", r.passes.at(-1), false);
  r.fromPage("crew:mouse", false); // the page's word doesn't outlast the pointer there
  check("X11: and keeps them while the pointer is there", r.passes.at(-1), false);
  Object.assign(r.pointer, { x: b.x - 100 });
  r.crew.lookForPointer();
  check("X11: the pointer gone: click-through again", r.passes.at(-1), true);
  r.crew.setEdge("off"); // stops looking (no timer left behind)
}

{
  // Not over full-screen apps: macOS keeps it off their Spaces.
  const r = rig();
  r.crew.setEdge("right");
  check("macOS: every desktop, not full-screen apps' Spaces", r.win().spaces, [true, { visibleOnFullScreen: false, skipTransformProcessType: true }]);
}
{
  // Windows: hidden while a full-screen app or presentation is in front, back after.
  let front = false;
  const r = rig({ platform: "win32", fullScreen: () => front });
  r.crew.setEdge("right");
  r.fromPage("crew:size", 1, false, false, true);
  check("Windows: shown", r.win().isVisible(), true);
  front = true;
  r.crew.lookForFullScreen();
  check("Windows: a full-screen app in front: hidden", r.win().isVisible(), false);
  r.fromPage("crew:size", 2, false, false, false); // an agent starts working meanwhile
  check("Windows: and stays hidden while it's there", r.win().isVisible(), false);
  front = false;
  r.crew.lookForFullScreen();
  check("Windows: gone: back", r.win().isVisible(), true);
  const broken = rig({ platform: "win32", fullScreen: () => { throw new Error("no"); } });
  broken.crew.setEdge("right");
  broken.fromPage("crew:size", 1, false, false, true);
  broken.crew.lookForFullScreen();
  check("Windows: can't tell: shown, as without the question", broken.win().isVisible(), true);
  r.crew.setEdge("off");
  broken.crew.setEdge("off");
}
{
  // X11: the main agent resting (small): only its drawing takes clicks, not its whole slot.
  const r = rig({ platform: "linux" });
  r.crew.setEdge("right");
  r.fromPage("crew:size", 1, false, false, true);
  const b = r.win().bounds;
  Object.assign(r.pointer, { x: b.x + b.width - 8 - 40, y: b.y + 8 + 6 }); // its slot's top-inner corner: empty
  r.crew.lookForPointer();
  check("X11, resting: the empty part of its slot lets clicks through", r.passes.at(-1), true);
  Object.assign(r.pointer, { x: b.x + b.width - 8 - 10, y: b.y + 8 + 40 }); // on the small drawing
  r.crew.lookForPointer();
  check("X11, resting: on the small drawing, it takes them", r.passes.at(-1), false);
  r.fromPage("crew:size", 1, false, true, true); // pointed at: grown, its name beside it
  Object.assign(r.pointer, { x: b.x + b.width - 8 - 40, y: b.y + 8 + 6 }); // onto its (grown) face
  r.crew.lookForPointer();
  check("X11, resting but pointed at: grown, its whole slot takes clicks", r.passes.at(-1), false);
  r.crew.setEdge("off");
}

console.log(failed ? `${failed} FAILED` : "ALL PASS");
process.exit(failed ? 1 : 0);
