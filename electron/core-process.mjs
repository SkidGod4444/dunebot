// The core's process, watched (main.mjs startCore). However it ends, `gone` is called once: it
// exited or crashed ('exit'), or never started ('error' with no 'exit': not executable, missing).
// A write to it after it's gone (EPIPE) is logged, not thrown: an uncaught 'error' is Electron's
// "JavaScript error in the main process" box. Checked by scripts/check_core_process.mjs.

/** `gone(why)`: the exit code, the signal, or the error's message. */
export function watchCore(child, gone, log) {
  let ended = false;
  const end = (why) => {
    if (ended) return;
    ended = true;
    gone(why);
  };
  child.on("error", (e) => {
    log(`core: ${e.message}`);
    end(e.message);
  });
  child.stdin?.on("error", (e) => log(`core: its input is closed (${e.code ?? e.message})`));
  child.on("exit", (code, signal) => end(code ?? signal));
}
