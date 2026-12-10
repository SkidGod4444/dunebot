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

/** How long one call to Hope's server may take. */
const SERVER_WAIT_MS = 15_000;
/** The most one answer about the account may take, whatever happens: less than the core waits (75 s). */
const ACCESS_DEADLINE_MS = 60_000;
/** After a start tops up expired credits from the card: how long it waits for them, and how often it looks. */
const TOP_UP_WAIT_MS = 30_000;
const TOP_UP_LOOK_MS = 2_500;
/** Billing pages on Hope's server, by the name the account page uses. */
const PAGES = {
  start: "/billing/start",
  card: "/billing/card",
  portal: "/billing/portal",
  ownAgent: "/billing/own-agent/start",
  ownAgentCard: "/billing/own-agent/card",
};

/** The server's access answer, only the fields the app uses; null if it isn't one. */
function accessOf(b) {
  if (!b || typeof b !== "object" || typeof b.ownAgent !== "boolean" || typeof b.hopeAI !== "boolean" || typeof b.voice !== "boolean") return null;
  return {
    ownAgent: b.ownAgent,
    hopeAI: b.hopeAI,
    voice: b.voice,
    selected: b.selected === "hope_ai" || b.selected === "own_agent" ? b.selected : null,
    topUp: ["none", "pending", "card_failed"].includes(b.topUp) ? b.topUp : "none",
  };
}

/** The server's own words in an error reply, if it sent some. */
function saidIn(b) {
  const e = b && typeof b === "object" ? b.error : null;
  return typeof e === "string" && e.length > 0 && e.length < 300 ? e : null;
}

/**
 * Hope's server for the signed-in account: what it allows, and its billing pages.
 * @param {{url: string, token: () => Promise<string | null>, fetch?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>, now?: () => number}} o
 */
export function hopeServer({ url, token, fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now }) {
  /** {status, body}, or {signedOut: true}. Throws when the server or the sign-in can't be reached. */
  async function request(method, path) {
    const t = await token();
    if (!t) return { signedOut: true };
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { authorization: `Bearer ${t}`, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
      ...(method === "POST" ? { body: "{}" } : {}),
      signal: AbortSignal.timeout(SERVER_WAIT_MS),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  return {
    /**
     * What the account allows: {access: {ownAgent, hopeAI, voice, selected, topUp}}, or {reason:
     * "signed-out" | "unreachable"}. `use`: the user started something at this computer, and the
     * server may top up expired credits from the card first (then this waits for them, up to 30 s).
     * Only those starts may pass `use`: schedules, bots and the account page look.
     */
    async access(use) {
      let timer;
      const late = new Promise((done) => {
        timer = setTimeout(() => done({ reason: "unreachable" }), ACCESS_DEADLINE_MS);
        timer.unref?.();
      });
      return Promise.race([this.accessNow(use), late]).finally(() => clearTimeout(timer));
    },

    async accessNow(use) {
      try {
        let r = await request(use ? "POST" : "GET", use ? "/billing/use" : "/billing/access");
        if (r.signedOut || r.status === 401) return { reason: "signed-out" };
        let access = r.status === 200 ? accessOf(r.body) : null;
        if (!access) return { reason: "unreachable" };
        const until = now() + TOP_UP_WAIT_MS;
        while (use && !access.hopeAI && access.topUp === "pending" && now() < until) {
          await sleep(TOP_UP_LOOK_MS);
          r = await request("GET", "/billing/access");
          const next = r.status === 200 ? accessOf(r.body) : null;
          if (!next) break;
          access = next;
        }
        return { access };
      } catch {
        return { reason: "unreachable" };
      }
    },

    /**
     * For Settings › Account: credits, prices and the own-agent plan, read together. {signedIn:
     * false} or {unreachable: true} when there's nothing to show.
     */
    async account() {
      try {
        const [access, balance, prices, ownAgent] = await Promise.all(
          ["/billing/access", "/billing/balance", "/billing/prices", "/billing/own-agent"].map((p) => request("GET", p)),
        );
        if ([access, balance, prices, ownAgent].some((r) => r.signedOut || r.status === 401)) return { signedIn: false };
        const a = access.status === 200 ? accessOf(access.body) : null;
        if (!a || prices.status !== 200) return { signedIn: true, unreachable: true };
        const credits = balance.status === 200 ? balance.body?.credits : null;
        return {
          signedIn: true,
          access: a,
          credits: credits && typeof credits.available === "number" ? { available: credits.available } : null,
          prices: prices.body,
          ownAgent: ownAgent.status === 200 ? ownAgent.body : null,
        };
      } catch {
        return { unreachable: true };
      }
    },

    /** A billing page's address (checkout, a new card, receipts): {url} (https only) or {error}. */
    async page(kind) {
      const path = PAGES[kind];
      if (!path) return { error: "Not a page Hope opens." };
      try {
        const r = await request("POST", path);
        if (r.signedOut || r.status === 401) return { error: "Sign in to Hope first." };
        if (r.status !== 200) return { error: saidIn(r.body) ?? "Hope's server couldn't open that page. Try again in a minute." };
        let u;
        try {
          u = new URL(r.body?.url);
        } catch {
          return { error: "Hope's server sent no page to open." };
        }
        if (u.protocol !== "https:") return { error: "Hope's server sent no page to open." };
        return { url: u.href };
      } catch {
        return { error: "Hope can't reach its server. Check your connection and try again." };
      }
    },
  };
}

/**
 * The store as the sign-in window's bridge sees it: `changed()` runs after each write it makes.
 * (Main's own token minting writes to the store directly, so it doesn't count.)
 */
export function watchedStorage(storage, changed) {
  return {
    ...storage,
    getItem: (key) => storage.getItem(key),
    setItem(key, value) {
      const r = storage.setItem(key, value);
      changed();
      return r;
    },
    removeItem(key) {
      const r = storage.removeItem(key);
      changed();
      return r;
    },
  };
}

/**
 * After the window's writes settle (1.5 s), whether anyone is signed in is checked again; `onChange`
 * runs when that differs from the last check (the first check counts: it's unknown before). Clerk
 * writes often while the window is open (it rotates its token), so most writes change nothing.
 */
export function signInWatch(tokens, onChange, settleMs = 1500) {
  let last = null;
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      tokens.forget();
      const now = await tokens.signedIn().catch(() => null);
      if (now === null || now === last) return;
      last = now;
      onChange();
    }, settleMs);
  };
}
