// Hope's server link (electron/hope-server.mjs):
//   - which addresses turn it on (https, or http to this computer), from the environment or the build;
//   - session tokens minted from the signed-in Clerk client the way Clerk's own page does (the
//     client's token as Bearer, _is_native=1), against a stand-in for Clerk's Frontend API: none
//     when signed out, one per minute at most, a rotated client token kept, one mint at a time.
//   node scripts/check_hope_server.mjs
import http from "node:http";
import { clerkSession, serverUrlOf } from "../electron/hope-server.mjs";

let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failed++;
};

// ---------------------------------------------------------------- addresses
check("no address: off", serverUrlOf({}, ""), null);
check("https from the environment", serverUrlOf({ HOPE_SERVER_URL: "https://api.example.test/" }, ""), "https://api.example.test");
check("the build's file", serverUrlOf({}, JSON.stringify({ publishableKey: "pk", serverUrl: "https://api.example.test/hope" })), "https://api.example.test/hope");
check("the environment wins", serverUrlOf({ HOPE_SERVER_URL: "http://localhost:8787" }, JSON.stringify({ serverUrl: "https://api.example.test" })), "http://localhost:8787");
for (const bad of ["http://api.example.test", "ftp://x.test", "https://user:pw@api.example.test", "https://api.example.test/?x=1", "not a url"]) {
  check(`refused: ${bad}`, serverUrlOf({ HOPE_SERVER_URL: bad }, ""), null);
}
check("a broken build file: off", serverUrlOf({}, "{"), null);

// ---------------------------------------------------------------- session tokens
const jwt = (exp, n) => `h.${Buffer.from(JSON.stringify({ exp, n })).toString("base64url")}.s`;
const clerk = { requests: [], signedIn: true, rotate: null, fail: 0, n: 0, now: 1_000_000 };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  clerk.requests.push({ method: req.method, path: url.pathname, native: url.searchParams.get("_is_native"), auth: req.headers.authorization });
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const rotated = clerk.rotate ? { authorization: `Bearer ${clerk.rotate}` } : {};
  if (clerk.fail) return send(clerk.fail, { errors: [] });
  if (req.headers.authorization !== "Bearer client-jwt-1" && req.headers.authorization !== "Bearer client-jwt-2") return send(401, { errors: [] });
  if (req.method === "GET" && url.pathname === "/v1/client") {
    return send(200, { response: { object: "client", sessions: clerk.signedIn ? [{ id: "sess_abc", status: "active" }] : [], last_active_session_id: clerk.signedIn ? "sess_abc" : null } }, rotated);
  }
  if (req.method === "POST" && url.pathname === "/v1/client/sessions/sess_abc/tokens") {
    clerk.n++;
    return setTimeout(() => send(200, { object: "token", jwt: jwt(Math.floor(clerk.now / 1000) + 60, clerk.n) }), 30);
  }
  send(404, { errors: [] });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

const store = new Map([["__clerk_client_jwt", "client-jwt-1"]]);
const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) };
const tokens = clerkSession({ storage, fapiHost: "made-up.clerk.accounts.dev", fapiBase: base, now: () => clerk.now });

const first = await tokens.token();
check("signed in: a session token", first, jwt(Math.floor(clerk.now / 1000) + 60, 1));
check(
  "asked as Clerk's page asks",
  clerk.requests.map((r) => [r.method, r.path, r.native, r.auth]),
  [
    ["GET", "/v1/client", "1", "Bearer client-jwt-1"],
    ["POST", "/v1/client/sessions/sess_abc/tokens", "1", "Bearer client-jwt-1"],
  ],
);
clerk.now += 30_000;
check("within the minute: the same token, nothing asked", [await tokens.token(), clerk.requests.length], [first, 2]);
clerk.now += 20_000;
const together = await Promise.all([tokens.token(), tokens.token(), tokens.token()]);
check("15 s before it runs out: one new token, however many ask", [new Set(together).size, clerk.n], [1, 2]);

clerk.rotate = "client-jwt-2";
tokens.forget();
await tokens.token();
check("Clerk's rotated client token is kept", store.get("__clerk_client_jwt"), "client-jwt-2");
clerk.rotate = null;

clerk.signedIn = false;
tokens.forget();
check("signed out (no session): none", await tokens.token(), null);
store.delete("__clerk_client_jwt");
tokens.forget();
const before = clerk.requests.length;
check("never signed in: none, and Clerk isn't asked", [await tokens.token(), clerk.requests.length - before], [null, 0]);

store.set("__clerk_client_jwt", "client-jwt-unknown");
check("a client Clerk doesn't know (401): none", await tokens.token(), null);
store.set("__clerk_client_jwt", "client-jwt-2");
clerk.signedIn = true;
clerk.fail = 503;
let threw = "";
try {
  await tokens.token();
} catch (e) {
  threw = e.message;
}
check("Clerk unreachable: says so, never a token", threw, "Hope's sign-in answered 503");
check("Clerk unreachable: a kept sign-in still counts as signed in", await tokens.signedIn(), true);
clerk.fail = 0;
clerk.signedIn = false;
tokens.forget();
check("signed out at Clerk: not signed in", await tokens.signedIn(), false);

server.close();
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
