// Hope was called "Dune Bot" until 2026-12-09, and the two are separate apps: both running would
// both answer ⌥⌘ and the dictation key, and fight over the same Telegram bot (Telegram hands a bot's
// messages to one app at a time). So at start Hope looks, once, whether Dune Bot is running: only
// the system's list of programs, never Dune Bot's folder. Then the user is asked to quit it.
import { execFile } from "node:child_process";

/** The system's command that lists the old app's process, and how to read its answer. */
export function lookup(platform) {
  if (platform === "darwin") return { cmd: "/usr/bin/pgrep", args: ["-x", "Dunebot"], found: (out) => /^\d+/m.test(out) };
  if (platform === "linux") return { cmd: "pgrep", args: ["-x", "dunebot"], found: (out) => /^\d+/m.test(out) };
  if (platform === "win32")
    return { cmd: "tasklist", args: ["/FI", "IMAGENAME eq Dunebot.exe", "/NH", "/FO", "CSV"], found: (out) => /^"Dunebot\.exe"/im.test(out) };
  return null;
}

/** Resolves true when Dune Bot is running. Anything that goes wrong (no such command, a timeout)
 * counts as not running: the question is only ever a reminder. */
export function oldAppRunning({ platform = process.platform, run = execFile } = {}) {
  const l = lookup(platform);
  if (!l) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      run(l.cmd, l.args, { timeout: 3000, windowsHide: true }, (_err, out) => resolve(l.found(String(out ?? ""))));
    } catch {
      resolve(false);
    }
  });
}

export const OLD_APP_MESSAGE = {
  title: "Dune Bot is still running",
  detail:
    "Hope is Dune Bot's new name. With both running, each would answer your keys and your Telegram bot. Quit Dune Bot (its icon in the menu bar or tray › Quit), then delete it.",
};

/** Settings still under the old name (DUNEBOT_…). Since the rename nothing reads them, so a copied
 * command would quietly do something else: a build not notarized or zipped, the local codemax
 * bundled, a self-check opening the app. Whatever reads HOPE_… refuses to start while one is set. */
export function oldSettings(env = process.env) {
  return Object.keys(env)
    .filter((k) => k.startsWith("DUNEBOT_"))
    .sort();
}

/** The words for that refusal, or null when there's nothing to refuse. */
export function oldSettingsProblem(env = process.env) {
  const old = oldSettings(env);
  if (!old.length) return null;
  const now = old.map((k) => k.replace(/^DUNEBOT_/, "HOPE_"));
  return `Stopped: ${old.join(", ")} ${old.length === 1 ? "is a setting" : "are settings"} from before the rename to Hope, and nothing reads ${old.length === 1 ? "it" : "them"} now. Use ${now.join(", ")}.`;
}

/** Stops this process (exit 2) when an old setting is set. */
export function refuseOldSettings(env = process.env) {
  const problem = oldSettingsProblem(env);
  if (!problem) return;
  console.error(problem);
  process.exit(2);
}
