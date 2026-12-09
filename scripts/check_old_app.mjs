// Hope looks once at start whether Dune Bot (its old name) still runs, from the system's list of
// programs only (electron/old-app.mjs). Stand-in runners: nothing is started.
import { lookup, oldAppRunning, OLD_APP_MESSAGE } from "../electron/old-app.mjs";

let failed = 0;
const check = (what, ok, got) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` (got ${JSON.stringify(got)})`}`);
  if (!ok) failed++;
};
const runner = (out, err = null) => {
  const seen = [];
  const run = (cmd, args, _opts, cb) => {
    seen.push([cmd, ...args]);
    cb(err, out);
  };
  return { run, seen };
};

for (const [platform, cmd, name] of [["darwin", "/usr/bin/pgrep", "Dunebot"], ["linux", "pgrep", "dunebot"], ["win32", "tasklist", "IMAGENAME eq Dunebot.exe"]]) {
  const l = lookup(platform);
  check(`${platform}: asks ${cmd} for the old app only`, l.cmd === cmd && l.args.includes(name), l);
}
check("other systems: no lookup", lookup("freebsd") === null && (await oldAppRunning({ platform: "freebsd" })) === false, lookup("freebsd"));

const mac = runner("4242\n");
check("macOS: a process id means it runs", (await oldAppRunning({ platform: "darwin", run: mac.run })) === true, mac.seen);
check("macOS: never Hope's own helpers (exact name)", mac.seen[0].includes("-x"), mac.seen);
check("macOS: pgrep finding nothing (exit 1, no output) means it doesn't", (await oldAppRunning({ platform: "darwin", run: runner("", Object.assign(new Error("exit 1"), { code: 1 })).run })) === false, null);
check("Linux: a process id means it runs", (await oldAppRunning({ platform: "linux", run: runner("77\n").run })) === true, null);
check(
  "Windows: tasklist's CSV line for Dunebot.exe means it runs",
  (await oldAppRunning({ platform: "win32", run: runner('"Dunebot.exe","5120","Console","1","120,000 K"\r\n').run })) === true,
  null,
);
check(
  "Windows: tasklist's \"no tasks\" answer means it doesn't",
  (await oldAppRunning({ platform: "win32", run: runner("INFO: No tasks are running which match the specified criteria.\r\n").run })) === false,
  null,
);
check("Windows: Hope.exe alone isn't Dune Bot", (await oldAppRunning({ platform: "win32", run: runner('"Hope.exe","5121","Console","1","90,000 K"\r\n').run })) === false, null);
check("a command that can't start counts as not running", (await oldAppRunning({ platform: "darwin", run: () => { throw new Error("ENOENT"); } })) === false, null);
check("the message says to quit Dune Bot", /Quit Dune Bot/.test(OLD_APP_MESSAGE.detail) && /still running/.test(OLD_APP_MESSAGE.title), OLD_APP_MESSAGE);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
