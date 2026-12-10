// Hope's server (hope-server): Hope's AI, its voice and the plans, for a signed-in Hope account.
// Off unless the server's address is set: in the environment (HOPE_SERVER_URL, for development) or
// written into the build (dist/account/config.json's `serverUrl`; scripts/package.mjs doesn't write
// one yet: the owner says when). With it off, nothing here runs and Hope works as before.
//
// The server knows who's asking from a Clerk session token, which lasts a minute. The sign-in
// window keeps the signed-in Clerk client (account.mjs, account-store.mjs); this mints session
// tokens from it in the main process, the way Clerk's own page does in that window: the client's
// token as a Bearer header to Clerk's Frontend API, with `_is_native=1`, keeping the rotated client
// token Clerk sends back. Session tokens are held in memory only, never written or logged.

const CLIENT_JWT = "__clerk_client_jwt";
/** A token is minted again this long before it runs out, so one in use doesn't expire mid-request. */
const EARLY_MS = 15_000;
const CLERK_WAIT_MS = 8_000;

/**
 * The server's address, or null (off). Only https, or http to this computer (development). The
 * environment wins over the build's file.
 */
export function serverUrlOf(env, buildFileText) {
  let fromBuild;
  try {
    fromBuild = buildFileText ? JSON.parse(buildFileText).serverUrl : undefined;
  } catch {
    fromBuild = undefined;
  }
  const raw = String(env.HOPE_SERVER_URL || fromBuild || "").trim();
  if (!raw) return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** When a JWT runs out, in ms (0 if it can't be read). */
function expiryOf(jwt) {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    return typeof claims.exp === "number" ? claims.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/**
 * Session tokens for the signed-in Hope account. `token()` is a fresh one (cached until 15 s before
 * it runs out), or null when nobody is signed in. Throws when Clerk can't be reached.
 * @param {{storage: {getItem: Function, setItem: Function}, fapiHost: string, fapiBase?: string,
 *   fetch?: typeof fetch, now?: () => number}} o
 */
export function clerkSession({ storage, fapiHost, fapiBase = `https://${fapiHost}`, fetch = globalThis.fetch, now = Date.now }) {
  let cached = null;
  let minting = null;

  async function fapi(path, method) {
    const clientJwt = await storage.getItem(CLIENT_JWT);
    if (!clientJwt) return null;
    const url = new URL(`${fapiBase}/v1${path}`);
    url.searchParams.set("_is_native", "1");
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${clientJwt}`, ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
      ...(method === "POST" ? { body: "" } : {}),
      signal: AbortSignal.timeout(CLERK_WAIT_MS),
    });
    const rotated = res.headers.get("authorization");
    if (rotated) await storage.setItem(CLIENT_JWT, rotated.startsWith("Bearer ") ? rotated.slice(7) : rotated);
    return res;
  }

  async function body(res) {
    const b = await res.json().catch(() => null);
    return b && typeof b === "object" && b.response && typeof b.response === "object" ? b.response : b;
  }

  async function mint() {
    const client = await fapi("/client", "GET");
    if (!client || client.status === 401 || client.status === 404) return null;
    if (!client.ok) throw new Error(`Hope's sign-in answered ${client.status}`);
    const c = await body(client);
    const sessions = Array.isArray(c?.sessions) ? c.sessions : [];
    const sid = c?.last_active_session_id ?? sessions.find((s) => s?.status === "active")?.id;
    if (typeof sid !== "string" || !/^[A-Za-z0-9_]{1,100}$/.test(sid)) return null;
    const res = await fapi(`/client/sessions/${sid}/tokens`, "POST");
    if (!res || res.status === 401 || res.status === 404) return null;
    if (!res.ok) throw new Error(`Hope's sign-in answered ${res.status}`);
    const jwt = (await body(res))?.jwt;
    if (typeof jwt !== "string" || !jwt) throw new Error("Hope's sign-in sent no token");
    return { jwt, exp: expiryOf(jwt) };
  }

  return {
    async token() {
      if (cached && now() < cached.exp - EARLY_MS) return cached.jwt;
      minting ??= mint().finally(() => {
        minting = null;
      });
      cached = await minting;
      return cached?.jwt ?? null;
    },
    /**
     * Whether someone is signed in, for the agent picker: a token minted says yes, none says no;
     * with Clerk out of reach, a kept sign-in counts (the request itself will say what's wrong).
     */
    async signedIn() {
      try {
        return !!(await this.token());
      } catch {
        return !!(await storage.getItem(CLIENT_JWT));
      }
    },
    /** Signed in or out in the account window: the next token is minted afresh. */
    forget() {
      cached = null;
    },
  };
}
