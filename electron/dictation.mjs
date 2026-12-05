// Dictation: hold Right ⌥ (macOS) or Right Ctrl (Windows, Linux on X11) on its own and talk; let go,
// and the core types what you said into the app in front. A keyboard without that key picks "Ctrl
// twice" instead (tap Ctrl, then hold it), in the menu bar's Keys or Settings › Keys. Wayland lets apps see no held keys: there a
// shortcut of the desktop's (GNOME's, gnome-keys.mjs) is pressed once to start and again to type. core/src/dictation.rs decides everything (the keys, what's typed, the sentence when
// it can't); here the microphone opens as for a hold to talk, with the "Listening…" card, and the menu
// bar has its switch. What was said never passes through here, and the log keeps only its length.

/**
 * @param {object} h
 * @param {(method: string, params?: object) => Promise<any>} h.call
 * @param {(...a: any[]) => void} h.log
 * @param {() => Promise<boolean>} [h.appleDictationOn] macOS: Apple's own Dictation is on
 * @param {(m: object) => void} h.emit an event as if from the core (windows and the tray see it)
 * @param {() => boolean} h.micBlocked the system says no to the microphone
 * @param {(step?: string) => void} h.openSetup
 * @param {(source: string) => Promise<any>} h.startVoice
 * @param {() => void} h.showListening "Listening…" beside the pointer (a card waiting there stays)
 * @param {() => void} h.hideListening hides the card if it shows only listening
 * @param {(key: string, value: string) => Promise<void>} h.savePref saves, then tells the windows
 * @param {() => void} h.refreshTray
 * @param {() => Promise<any>} [h.readyToType] Wayland: opens the typing session (the desktop may ask)
 * @param {() => number | null} [h.frontApp] the process id of the app in front (-1 or null: unknown)
 * @param {{ ipcMain: Electron.IpcMain, from: (sender: Electron.WebContents) => boolean }} [h.test]
 *   hidden-window checks only: a page may hand over words as if just said (no microphone)
 */
export function createDictation(h) {
  let hold = null; // the hold in progress: its start, so a release or cancel waits for the mic to open
  let typing = false;
  let watching = false; // the core reads the keyboard (the desktop app; not on Wayland)
  let usable = false; // and the chosen key is on it (Linux: a keyboard may have no Right Ctrl)
  let on = true;
  let keys = "Right ⌥";
  let holdHow = null; // what's done with the key: "hold Right ⌥", "tap ⌃, then hold it"
  let chosen = null; // the key picked (pref dictation.key), and what can be picked
  let choices = [];
  let apple = false; // ⌃ twice picked and Apple's own Dictation on: its shortcut may be Control twice too
  let pressKey = null; // Wayland: the shortcut pressed to start and again to type
  let lastPress = 0;
  const fronts = new Map(); // recording number → the app in front when it began (the words go there)

  /** `after`: ms to wait before the recording ends (a pressed shortcut's keys being let go). */
  function onKeys(kind, { after = 0 } = {}) {
    h.log(`dictation ${kind}`);
    if (kind === "hold-start") {
      if (h.micBlocked()) {
        hold = null;
        return h.openSetup("mic");
      }
      h.showListening();
      const started = h.startVoice("dictation").catch((e) => {
        h.emit({ event: "voice.state", state: "error", message: e.message });
        throw e;
      });
      const front = h.frontApp?.() ?? null;
      started.then(
        (r) => {
          if (r?.recording != null) {
            fronts.set(r.recording, front);
            if (fronts.size > 8) fronts.delete(fronts.keys().next().value);
          }
          if (hold?.started === started) hold.recording = r?.recording; // the core's number for it
        },
        () => {
          if (hold?.started === started) hold = null; // the microphone didn't open: nothing to end
        },
      );
      hold = { started };
      return;
    }
    const was = hold;
    hold = null;
    if (!was) return;
    if (kind === "hold-end")
      was.started
        .then(() => new Promise((r) => setTimeout(r, after)))
        .then(() => h.call("dictation.stop"))
        .catch(() => {});
    if (kind === "hold-cancel") {
      // The key was part of a shortcut or a special character: nothing is typed. (While the words of a
      // recording that stopped itself at 60 s are being typed, the card stays.)
      was.started.then(() => h.call("dictation.cancel")).catch(() => {});
      if (!typing) h.hideListening();
    }
  }

  /**
   * Wayland: the shortcut was pressed (GNOME runs Dune Bot with --dictate). Once starts listening;
   * again types what was said. A press within half a second of the last is the same one (a double
   * tap); one while the words are being typed is ignored.
   */
  function press() {
    const now = Date.now();
    if (now - lastPress < 500) return void h.log("dictation: pressed again too soon, ignored");
    lastPress = now;
    if (!on) return void h.log("dictation is off: press ignored");
    if (typing) return void h.log("dictation: still typing, press ignored");
    if (!hold) {
      onKeys("hold-start");
      // The typing session is opened now, while the user talks, not after: if the desktop has to ask
      // (its box takes the keyboard), this dictation is called off and the box comes first.
      const started = hold?.started;
      if (started && h.readyToType)
        h.readyToType().catch((e) => {
          if (hold?.started !== started) return;
          h.log(`dictation: can't type yet (${e.message.slice(0, 160)})`);
          onKeys("hold-cancel");
          // The app's own sentence when it has one; otherwise the desktop is asking first (its box).
          const message = /^Nothing typed/.test(e.message) ? e.message : `Nothing typed: answer the desktop's box first, then press ${pressKey} again.`;
          h.emit({ event: "dictation.state", state: "nothing", message });
        });
      return;
    }
    // Again: what was said is typed once the shortcut's keys are let go (a character typed while
    // Super or Alt is down would be a shortcut). The recording runs on a moment meanwhile.
    onKeys("hold-end", { after: 350 });
  }

  /** The stop key: a dictation listening for a second press is called off (nothing typed). */
  function stop() {
    if (hold) onKeys("hold-cancel");
  }

  /** Wayland: the shortcut that dictates (null: none, or not Wayland). The core says it in its notes. */
  function setPressKey(k) {
    pressKey = k || null;
    h.call("dictation.pressed", { keys: pressKey }).catch(() => {});
    h.log(`dictation: ${pressKey ? `press ${pressKey} to start, again to type` : "no shortcut"}`);
    h.refreshTray();
  }

  /** What the user does, for the menu bar. */
  const how = () => (pressKey && !watching ? `press ${pressKey}` : holdHow || `hold ${keys}`);
  const available = () => usable || !!pressKey;

  function onEvent(m) {
    switch (m.event) {
      case "dictation":
        return onKeys(m.kind);
      case "dictation.ready":
        usable = !!m.available;
        watching = m.watching ?? usable;
        on = !!m.on;
        keys = m.keys || keys;
        holdHow = m.how || null;
        chosen = m.key || null;
        choices = Array.isArray(m.choices) ? m.choices : [];
        h.log(`dictation ${available() ? (on ? `on (${how()})` : "off") : watching ? `unavailable: no ${keys} on this keyboard` : "unavailable"}`);
        apple = false;
        if (chosen === "ctrl-twice" && h.appleDictationOn)
          h.appleDictationOn().then((yes) => {
            apple = yes && chosen === "ctrl-twice";
            if (apple) h.log("dictation: Apple's own Dictation is on too; if its shortcut is Control twice, both start");
            h.refreshTray();
          });
        return h.refreshTray();
      case "dictation.state":
        // The hold's own recording is over: it stopped itself (60 s) while still held. Words from the
        // one before, let go a moment ago, arrive while the next is held: that hold carries on.
        if (hold && m.recording != null && m.recording === hold.recording) hold = null;
        typing = m.state === "typing";
        // Lengths and Dune Bot's own sentences only, never the words.
        h.log(`dictation ${m.state}${m.chars ? `, ${m.chars} characters` : ""}${m.message ? `: ${m.message}` : ""}`);
        return;
    }
  }

  /** The menu bar: what the key does, under Talk (when it's on). */
  const hint = () => (available() && on ? [{ label: `Dictate                  ${how()}`, enabled: false }] : []);
  /** The menu bar's Keys: the switch, and which key (when the keyboard is read: not on Wayland). */
  const menu = () => {
    if (!available() && !watching) return [];
    const items = [{ type: "separator" }];
    if (available()) items.push({ label: `${how()[0].toUpperCase()}${how().slice(1)} to type what you say`, type: "checkbox", checked: on, click: () => h.savePref("dictation", on ? "off" : "on") });
    else items.push({ label: `Dictation: this keyboard has no ${keys}`, enabled: false });
    if (apple && on) items.push({ label: "Apple's Dictation is on too: if its shortcut is Control twice, both start", enabled: false });
    if (watching && choices.length > 1)
      items.push({
        label: "Dictation key",
        submenu: choices.map((c) => ({ label: c.label, type: "radio", checked: c.name === chosen, click: () => h.savePref("dictation.key", c.name) })),
      });
    return items;
  };

  if (h.test)
    h.test.ipcMain.on("test:dictate", (e, text) => {
      if (!h.test.from(e.sender)) return;
      h.call("dictation.feed", { text: String(text).slice(0, 500) }).catch((err) => h.log(`dictation feed: ${err.message}`));
    });

  /** Before a dictation's words are typed (main.mjs inputForCore, `recording` from the core): throws
   * if another app is in front than the one it began in. Typing that isn't a dictation's, or a front
   * app that can't be told, goes ahead. */
  function checkFront(recording, now) {
    const was = fronts.get(recording);
    if (recording == null || was == null || was < 0 || now == null || now < 0 || was === now) return;
    throw new Error("The app in front changed since the dictation began, so nothing was typed.");
  }

  return { onEvent, hint, menu, press, stop, setPressKey, checkFront };
}
