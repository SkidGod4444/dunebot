// Hope's server link (electron/hope-server.mjs):
//   - which addresses turn it on (https, or http to this computer), from the environment or the build;
//   - session tokens minted from the signed-in Clerk client the way Clerk's own page does (the
//     client's token as Bearer, _is_native=1), against a stand-in for Clerk's Frontend API: none
//     when signed out, one per minute at most, a rotated client token kept, one mint at a time.
//   - what the account allows (the gate) and its billing pages, against a stand-in for Hope's
//     server: only the user's starts POST /billing/use; looks never do; a pending top-up is waited
//     for; signed out and out of reach told apart; only https pages;
//   - a sign-in or sign-out in the account window heard while it's open (account.mjs).
//   node scripts/check_hope_server.mjs
import http from "node:http";
import { clerkSession, hopeServer, serverUrlOf, signInWatch, watchedStorage } from "../electron/hope-server.mjs";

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

// ---------------------------------------------------------------- Hope's server: the gate and the account page
const hs = { requests: [], replies: {}, down: false };
const stand = http.createServer((req, res) => {
  hs.requests.push({ method: req.method, path: req.url, auth: req.headers.authorization });
  const key = `${req.method} ${req.url}`;
  const queue = hs.replies[key];
  const [status, body] = Array.isArray(queue) && Array.isArray(queue[0]) ? (queue.length > 1 ? queue.shift() : queue[0]) : (queue ?? [404, { error: "no such route" }]);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
});
await new Promise((r) => stand.listen(0, "127.0.0.1", r));
const hsBase = `http://127.0.0.1:${stand.address().port}`;
const allows = (o) => ({ ownAgent: true, hopeAI: true, voice: true, selected: "hope_ai", topUp: "none", ...o });
let hsToken = "session-1";
let clock = 0;
const naps = [];
const hope = hopeServer({
  url: hsBase,
  token: async () => {
    if (hsToken instanceof Error) throw hsToken;
    return hsToken;
  },
  sleep: async (ms) => {
    naps.push(ms);
    clock += ms;
  },
  now: () => clock,
});
const sent = () => hs.requests.map((r) => `${r.method} ${r.path}`);

hs.replies = { "GET /billing/access": [200, allows({ hopeAI: false, voice: false, selected: "own_agent" })] };
check("look: GET /billing/access, the session as Bearer", [await hope.access(false), sent(), hs.requests[0].auth], [
  { access: allows({ hopeAI: false, voice: false, selected: "own_agent" }) },
  ["GET /billing/access"],
  "Bearer session-1",
]);
hs.requests = [];
hs.replies = { "POST /billing/use": [200, allows()] };
check("the user's start: POST /billing/use", [await hope.access(true), sent()], [{ access: allows() }, ["POST /billing/use"]]);

// A start that tops up expired credits: the charge is made, the credits come by webhook.
hs.requests = [];
hs.replies = {
  "POST /billing/use": [200, allows({ hopeAI: false, voice: false, topUp: "pending" })],
  "GET /billing/access": [[200, allows({ hopeAI: false, voice: false, topUp: "pending" })], [200, allows()]],
};
check("a top-up under way is waited for, by looking", [await hope.access(true), sent(), naps.length > 0], [
  { access: allows() },
  ["POST /billing/use", "GET /billing/access", "GET /billing/access"],
  true,
]);
hs.requests = [];
naps.length = 0;
hs.replies = { "POST /billing/use": [200, allows({ ownAgent: false, hopeAI: false, voice: false, topUp: "pending" })], "GET /billing/access": [200, allows({ ownAgent: false, hopeAI: false, voice: false, topUp: "pending" })] };
const waited = await hope.access(true);
check("...for 30 s at most, then the server's answer stands", [waited.access.hopeAI, clock >= 30_000 && naps.length <= 13], [false, true]);
hs.requests = [];
hs.replies = { "GET /billing/access": [200, allows({ hopeAI: false, voice: false, topUp: "pending" })] };
await hope.access(false);
check("a look never waits or uses", sent(), ["GET /billing/access"]);

hs.requests = [];
hsToken = null;
check("signed out: told so, and the server isn't asked", [await hope.access(true), hs.requests.length], [{ reason: "signed-out" }, 0]);
hsToken = new Error("Hope's sign-in answered 503");
check("sign-in out of reach: unreachable", await hope.access(true), { reason: "unreachable" });
hsToken = "session-1";
hs.replies = { "POST /billing/use": [401, { error: "Sign in first." }] };
check("the server says signed out (401)", await hope.access(true), { reason: "signed-out" });
hs.replies = { "POST /billing/use": [503, { error: "Can't read your credits right now. Try again in a minute." }] };
check("the server can't read credits (503): unreachable", await hope.access(true), { reason: "unreachable" });
hs.replies = { "POST /billing/use": [200, { ownAgent: "yes" }] };
check("an answer that isn't one: unreachable", await hope.access(true), { reason: "unreachable" });
const gone = hopeServer({ url: "http://127.0.0.1:9", token: async () => "session-1" });
check("the server down: unreachable", await gone.access(false), { reason: "unreachable" });

// Settings › Account: reads only.
hs.requests = [];
hs.replies = {
  "GET /billing/access": [200, allows()],
  "GET /billing/balance": [200, { plan: { active: true }, credits: { available: 12.5, balance: 12.5 }, topUp: "none" }],
  "GET /billing/prices": [200, { currency: "USD", taxOnTop: true, start: { cents: 2000, credits: 25 }, topUp: { cents: 1000, credits: 10 }, ownAgent: { cents: 599 } }],
  "GET /billing/own-agent": [200, { status: null, access: false }],
};
const acct = await hope.account();
check("the account page: plan, credits and prices, all looked up", [acct.signedIn, acct.access, acct.credits, acct.prices.start.cents, sent().filter((r) => r.startsWith("POST")).length], [
  true,
  allows(),
  { available: 12.5 },
  2000,
  0,
]);
hs.replies["GET /billing/prices"] = [401, { error: "Sign in first." }];
check("the account page signed out", await hope.account(), { signedIn: false });

// Billing pages: the server's address, https only.
hs.requests = [];
hs.replies = { "POST /billing/start": [200, { url: "https://checkout.example.test/s/123" }] };
check("checkout: the address to open", [await hope.page("start"), sent()], [{ url: "https://checkout.example.test/s/123" }, ["POST /billing/start"]]);
hs.replies = { "POST /billing/portal": [200, { url: "http://checkout.example.test/p" }] };
check("an address that isn't https is never opened", await hope.page("portal"), { error: "Hope's server sent no page to open." });
hs.replies = { "POST /billing/start": [409, { error: "Hope's AI is already started." }] };
check("the server's own words when it says no", await hope.page("start"), { error: "Hope's AI is already started." });
hs.requests = [];
check("a page Hope doesn't know: not asked", [await hope.page("../webhooks/dodo"), hs.requests.length], [{ error: "Not a page Hope opens." }, 0]);
const byName = [];
for (const k of ["card", "ownAgent", "ownAgentCard"]) {
  await hope.page(k);
  byName.push(sent().at(-1));
}
check("pages by name", byName, [
  "POST /billing/card",
  "POST /billing/own-agent/start",
  "POST /billing/own-agent/card",
]);
stand.close();

// ---------------------------------------------------------------- signing in with the window open
{
  const writes = [];
  const kept = { getItem: (k) => `v-${k}`, setItem: (k, v) => void writes.push(["set", k]), removeItem: (k) => void writes.push(["remove", k]) };
  let n = 0;
  const watched = watchedStorage(kept, () => n++);
  watched.getItem("__clerk_client_jwt");
  watched.setItem("__clerk_client_jwt", "x");
  watched.removeItem("__clerk_client_jwt");
  check("the window's writes are kept and heard; reads aren't", [writes, n, watched.getItem("a")], [[["set", "__clerk_client_jwt"], ["remove", "__clerk_client_jwt"]], 2, "v-a"]);
  let signed = false;
  let forgot = 0;
  const fakeTokens = { forget: () => forgot++, signedIn: async () => signed };
  const heard = [];
  const write = signInWatch(fakeTokens, () => heard.push(signed), 20);
  const settle = () => new Promise((r) => setTimeout(r, 60));
  write();
  write();
  await settle();
  signed = true;
  write();
  await settle();
  write();
  await settle();
  signed = false;
  write();
  await settle();
  check("a change is heard once per change, after the writes settle", [heard, forgot], [[false, true, false], 4]);
}

server.close();
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
