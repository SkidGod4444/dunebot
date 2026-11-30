// The update check (electron/updates.mjs) reads GitHub's answer right: only a newer, published,
// plain version counts; errors throw (the app logs them and tries again tomorrow).
//   node scripts/check_updates.mjs          stand-in answers only
//   node scripts/check_updates.mjs --live   also asks GitHub for real (one request)
import { isNewer, newerRelease, parseVersion } from "../electron/updates.mjs";

let failed = 0;
const check = (name, ok, got) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
};
const answer = (body, status = 200) => async (url, opts) => {
  check(`asks only GitHub's latest-release address (${url})`, url === "https://api.github.com/repos/SkidGod4444/dunebot/releases/latest", url);
  const h = opts?.headers ?? {};
  check("the same request from everyone: no cookies, fixed language and agent", opts?.credentials === "omit" && Object.keys(h).sort().join() === "accept,accept-language,user-agent" && h["accept-language"] === "en" && h["user-agent"] === "Dunebot-update-check", opts);
  return { ok: status < 400, status, json: async () => body };
};

check("v0.2.0 reads as 0.2.0", JSON.stringify(parseVersion("v0.2.0")) === "[0,2,0]", parseVersion("v0.2.0"));
for (const bad of ["0.2", "0.2.0-beta", "latest", "", null, "v0.2.0.1", "12345.0.0"]) check(`${JSON.stringify(bad)} isn't a version`, parseVersion(bad) === null, parseVersion(bad));
check("0.10.0 is after 0.9.9", isNewer([0, 10, 0], [0, 9, 9]), false);
check("1.0.0 isn't after 1.0.0", !isNewer([1, 0, 0], [1, 0, 0]), true);

const cases = [
  ["a newer release", { tag_name: "v0.2.0" }, "0.1.0", "0.2.0"],
  ["the same version", { tag_name: "v0.1.0" }, "0.1.0", null],
  ["an older one", { tag_name: "v0.0.9" }, "0.1.0", null],
  ["a draft", { tag_name: "v9.0.0", draft: true }, "0.1.0", null],
  ["a pre-release", { tag_name: "v9.0.0", prerelease: true }, "0.1.0", null],
  ["a tag that isn't a version", { tag_name: "nightly" }, "0.1.0", null],
  ["no answer at all", null, "0.1.0", null],
];
for (const [name, body, current, want] of cases) {
  const got = await newerRelease(answer(body), current);
  check(`${name}: ${want ?? "nothing"}`, got === want, got);
}
for (const [name, fetchFn] of [
  ["GitHub answers 403 (rate limit)", answer({ message: "rate limited" }, 403)],
  ["no network", async () => { throw new Error("getaddrinfo ENOTFOUND api.github.com"); }],
]) {
  const threw = await newerRelease(fetchFn, "0.1.0").then(() => false, () => true);
  check(`${name}: throws, so the app logs it and tries tomorrow`, threw, threw);
}

if (process.argv.includes("--live")) {
  const live = await newerRelease(fetch, "0.0.1").catch((e) => `error: ${e.message}`);
  check(`GitHub for real: a version newer than 0.0.1 (${live})`, parseVersion(live) !== null, live);
}
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
