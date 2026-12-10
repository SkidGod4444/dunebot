// Hope's API agent: Claude or OpenAI with the user's own API key, or Hope's AI (Claude through
// hope-server, paid from the user's Hope credits), through the Vercel AI SDK.
//
// The app starts it in an Electron utility process (electron/api-agent.mjs) when the core asks
// (core/src/api_agent.rs) and hands it, by message only, where to reach the core and the key. It
// connects to the core's one-time loopback port and speaks the part of `codemax serve` the core
// uses (agent.rs): it says {"event":"ready"}, answers `configure` and `prompt`, takes a `cancel`
// notification, streams {"event":"text_delta"}, and exits when the connection closes.
//
// Its only tools are Hope's own, through the chat's MCP endpoint: every call passes the core's
// gate and its Allow cards. Nothing is written to disk; the key is never logged, put in the
// environment or sent anywhere but the provider.
//
// Hope's AI has no key here: it asks the app for a session token before each request (they last a
// minute) and sends it as the key, to hope-server only.
//
// Tests run it with plain Node: `node host.mjs` reads the start message as one JSON line on stdin,
// asks for session tokens as {"type":"session","id":n} lines on stdout, and reads the answers on stdin.
import http from "node:http";
import net from "node:net";
import { createInterface } from "node:readline";
import { createMCPClient } from "@ai-sdk/mcp";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { isStepCount, streamText } from "ai";

/** Model steps (a tool call and its answer is one) in one message before it stops and says so. */
export const MAX_STEPS = 40;
const NAMES = { anthropic: "Anthropic", openai: "OpenAI", hope: "Hope's AI" };
const SIGN_IN = "Sign in to Hope (Settings › Account) to use Hope's AI.";
const UNREACHABLE = "Hope couldn't reach its sign-in service to check your account. Check your connection and try again.";
/**
 * How long a request waits for the app to hand over a session token: more than the app's worst case
 * (two calls to Clerk of 8 s each, electron/hope-server.mjs).
 */
const SESSION_WAIT_MS = 20_000;

/** A sentence for the user, said by this agent itself (no request went out). */
class HopeSaid extends Error {}
/** The sentence for no session token: signed out, or the app couldn't reach Clerk to tell. */
const noSession = (reason) => (reason === "unreachable" ? UNREACHABLE : SIGN_IN);

const log = (s) => process.stderr.write(`api-agent: ${s}\n`);
// The app keeps this process's stderr in its log file. The AI libraries print a failed request
// whole (the chat, the tools' output) and warnings with console: none of that goes there. What
// this agent says is only `log`'s lines, which never hold the chat or the key.
globalThis.AI_SDK_LOG_WARNINGS = false;
for (const k of ["log", "info", "warn", "error", "debug", "trace", "dir"]) console[k] = () => {};

/**
 * fetch for the chat's MCP endpoint, over node:http: a tool on Ask waits for the user's answer
 * (up to 15 minutes, core/src/app.rs), longer than fetch's own timeouts allow. Loopback only.
 */
export function loopbackFetch(url, init = {}) {
  const u = new URL(String(url));
  if (u.protocol !== "http:" || u.hostname !== "127.0.0.1") return Promise.reject(new Error("Hope's tools are only on this computer"));
  return new Promise((resolve, reject) => {
    const headers = {};
    new Headers(init.headers ?? {}).forEach((v, k) => (headers[k] = v));
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: init.method ?? "GET", headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("error", reject);
      res.on("end", () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const one of [v].flat()) if (one != null) h.append(k, one);
        const empty = [101, 204, 205, 304].includes(res.statusCode);
        resolve(new Response(empty ? null : Buffer.concat(chunks), { status: res.statusCode, headers: h }));
      });
    });
    req.on("error", reject);
    const signal = init.signal;
    if (signal) {
      if (signal.aborted) return req.destroy(signal.reason ?? new Error("aborted"));
      signal.addEventListener("abort", () => req.destroy(signal.reason ?? new Error("aborted")), { once: true });
    }
    if (init.body != null) req.write(typeof init.body === "string" ? init.body : Buffer.from(init.body));
    req.end();
  });
}

/** A plain sentence for a failed request: what went wrong and what to do. Never the key. */
export function plainError(provider, e) {
  const name = NAMES[provider] ?? provider;
  const status = e?.statusCode ?? e?.lastError?.statusCode;
  const said = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 200);
  if (provider === "hope") {
    if (e instanceof HopeSaid) return e.message;
    if (status === 401) return SIGN_IN;
    // hope-server's own sentences are written for the user (out of credits, can't check them now...):
    // as they are, after any retries (the last one's).
    const fromServer = (e?.lastError ?? e)?.data?.error?.message;
    if (typeof fromServer === "string" && fromServer.trim()) return fromServer.replace(/\s+/g, " ").trim().slice(0, 300);
    if (status >= 500) return `Hope's AI had a problem on its side (${status}). Try again in a minute.`;
    if (status) return `Hope's AI refused the request (${status}).`;
    return `Hope couldn't reach its server: ${said}`;
  }
  if (status === 401 || status === 403) return `${name} refused the API key (${status}). Check it in Settings › AI.`;
  if (status === 429) return `${name} says too many requests, or no credit left (429). Try again in a minute, or check your ${name} account.`;
  if (status === 404) return `${name} doesn't know that model (404). Check the model name in Settings › AI.`;
  if (status >= 500) return `${name} had a problem on its side (${status}). Try again in a minute.`;
  if (status) return `${name} refused the request (${status}): ${said}`;
  return `Hope couldn't reach ${name}: ${said}`;
}

const EFFORTS = ["low", "medium", "high"];

/**
 * fetch for Hope's AI: each request carries a fresh session token as its key. With none (signed
 * out, or the app couldn't reach Clerk) it doesn't go out, and the chat says which.
 * `askSession()` resolves to {token, reason}.
 */
export function hopeFetch(askSession, inner = fetch) {
  return async (url, init = {}) => {
    const { token, reason } = await askSession();
    if (!token) throw new HopeSaid(noSession(reason));
    const headers = new Headers(init.headers);
    headers.set("x-api-key", token);
    return inner(url, { ...init, headers });
  };
}

export function createHost({ send, key, baseURL, askSession = async () => ({ token: null, reason: "signed-out" }) }) {
  let config = null;
  let provider = null;
  let mcp = null;
  let tools = null;
  let messages = [];
  let running = null;

  function model(name) {
    if (provider === "hope") return createAnthropic({ apiKey: "hope-session", baseURL, fetch: hopeFetch(askSession) })(name);
    const opts = { apiKey: key, ...(baseURL ? { baseURL } : {}) };
    if (provider === "anthropic") return createAnthropic(opts)(name);
    if (provider === "openai") return createOpenAI(opts)(name);
    throw new Error(`unknown provider ${provider}`);
  }

  async function configure(p) {
    provider = p.provider;
    if (!NAMES[provider]) throw new Error(`Unknown provider "${provider}".`);
    if (provider === "hope") {
      if (!baseURL) throw new Error("Hope's AI isn't set up in this build of Hope.");
      // Signed out: said now, not after the user's first message has gone nowhere.
      const s = await askSession();
      if (!s.token) throw new Error(noSession(s.reason));
    } else if (!key) throw new Error(`No ${NAMES[provider]} API key is saved. Add one in Settings › AI.`);
    if (typeof p.model !== "string" || !p.model) throw new Error("No model is set. Pick one in Settings › AI.");
    config = p;
    const server = p.mcp?.[0]?.transport;
    if (!server?.url) throw new Error("no tools endpoint");
    await mcp?.close().catch(() => {});
    mcp = await createMCPClient({
      transport: { type: "http", url: server.url, headers: server.headers, fetch: loopbackFetch },
      // The core's endpoint is a plain MCP server: it starts with `initialize`.
      protocolVersionDiscovery: false,
      clientName: "hope-api-agent",
    });
    tools = await mcp.tools();
    // A chat reopened after its agent was closed: the conversation so far, as plain text.
    messages = (Array.isArray(p.history) ? p.history : [])
      .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text)
      .map((m) => ({ role: m.role, content: m.text }));
    log(`${provider} ${p.model}${EFFORTS.includes(p.effort) ? ` (${p.effort} effort)` : ""}: ${Object.keys(tools).length} tools, ${messages.length} earlier messages`);
    return { session: null };
  }

  async function prompt(p) {
    if (!config) throw new Error("not configured");
    const before = messages.length;
    messages.push({ role: "user", content: String(p.text ?? "") });
    running = new AbortController();
    const result = streamText({
      model: model(config.model),
      instructions: config.instructions,
      messages: [...messages],
      tools,
      stopWhen: isStepCount(MAX_STEPS),
      abortSignal: running.signal,
      maxRetries: 2,
      // A failed request comes as the stream's error part (below), said in plain words.
      onError: () => {},
      // Claude: cache the long, unchanging start (instructions, tools, the chat so far). OpenAI: don't
      // keep the chat on OpenAI's side (`store`); each request carries what it needs.
      // A bot (a working agent) asks Claude for "medium" effort (core/src/api_agent.rs, BOT_EFFORT).
      providerOptions:
        provider === "anthropic" || provider === "hope"
          ? { anthropic: { cacheControl: { type: "ephemeral" }, ...(EFFORTS.includes(config.effort) ? { effort: config.effort } : {}) } }
          : { openai: { store: false } },
    });
    let text = "";
    let error = null;
    let finish = null;
    let stoppedBy = null;
    let cancelled = false;
    try {
      for await (const part of result.stream) {
        if (part.type === "text-delta") {
          text += part.text;
          send({ event: "text_delta", text: part.text });
        } else if (part.type === "error") error ??= part.error;
        else if (part.type === "abort") cancelled = true;
        else if (part.type === "finish") {
          finish = part.finishReason;
          stoppedBy = part.stoppedBy ?? null;
        } else if (part.type === "tool-error") log(`tool ${part.toolName} failed`);
      }
    } catch (e) {
      if (running?.signal.aborted) cancelled = true;
      else error ??= e;
    }
    const aborted = cancelled || running?.signal.aborted;
    running = null;
    if (!aborted && !error) {
      try {
        messages.push(...(await result.responseMessages));
      } catch (e) {
        error = e;
      }
    }
    if (aborted || error) {
      // Keep the record simple and valid: what was asked, and what was said before it stopped.
      messages.length = before;
      messages.push({ role: "user", content: String(p.text ?? "") });
      messages.push({ role: "assistant", content: text || (aborted ? "(stopped)" : "(failed)") });
    }
    if (aborted) return { stopReason: "cancelled" };
    if (error) {
      const said = plainError(provider, error);
      log(`request failed: ${said}`);
      return { stopReason: "error", error: said };
    }
    if (finish === "content-filter") {
      return { stopReason: "error", error: `${NAMES[provider]} declined to answer this one.` };
    }
    if (stoppedBy === "stop-condition") {
      send({ event: "text_delta", text: `\n\n(Stopped after ${MAX_STEPS} steps. Say "go on" to continue.)` });
      return { stopReason: "max_turn_requests" };
    }
    return { stopReason: finish === "length" ? "max_tokens" : "end_turn" };
  }

  const methods = { configure, prompt };
  return {
    async handle(m) {
      if (m.method === "cancel" && m.id == null) return running?.abort();
      if (m.id == null) return;
      const f = methods[m.method];
      if (!f) return send({ id: m.id, error: `unknown method ${m.method}` });
      try {
        send({ id: m.id, result: await f(m.params ?? {}) });
      } catch (e) {
        log(`${m.method} failed: ${e?.message ?? e}`);
        send({ id: m.id, error: String(e?.message ?? e) });
      }
    },
    async close() {
      running?.abort();
      await mcp?.close().catch(() => {});
    },
  };
}

/**
 * Asks the app for session tokens: `ask()` resolves to {token, reason} (reason, with no token:
 * "signed-out", or "unreachable" when the app couldn't reach Clerk or didn't answer in 20 s).
 */
function sessionAsker(post) {
  const waiting = new Map();
  let n = 0;
  return {
    ask() {
      return new Promise((resolve) => {
        const id = ++n;
        waiting.set(id, resolve);
        post({ type: "session", id });
        setTimeout(() => {
          if (waiting.delete(id)) resolve({ token: null, reason: "unreachable" });
        }, SESSION_WAIT_MS).unref?.();
      });
    },
    answer(m) {
      const resolve = waiting.get(m.id);
      if (!resolve) return;
      waiting.delete(m.id);
      const token = typeof m.value === "string" && m.value ? m.value : null;
      resolve({ token, reason: token ? null : m.reason === "unreachable" ? "unreachable" : "signed-out" });
    },
  };
}

/** Connects to the core and serves it until the connection closes. */
function begin(start, askSession) {
  const sock = net.connect({ host: "127.0.0.1", port: Number(start.port) });
  sock.setNoDelay(true);
  const send = (v) => sock.write(JSON.stringify(v) + "\n");
  const host = createHost({ send, key: start.key || null, baseURL: start.baseURL || null, askSession });
  start.key = null;
  sock.on("connect", () => {
    sock.write(`${start.token}\n`);
    send({ event: "ready" });
  });
  createInterface({ input: sock }).on("line", (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    host.handle(m);
  });
  const end = async () => {
    await host.close();
    process.exit(0);
  };
  sock.on("close", end);
  sock.on("error", (e) => {
    log(`connection: ${e.message}`);
    end();
  });
}

if (process.parentPort) {
  // Electron utility process: the app's first message says where the core is, and the key; later
  // ones are session tokens for Hope's AI.
  const port = process.parentPort;
  const sessions = sessionAsker((m) => port.postMessage(m));
  let started = false;
  port.on("message", (e) => {
    const m = e.data ?? {};
    if (m.type === "session") return sessions.answer(m);
    if (started) return;
    started = true;
    begin(m, sessions.ask);
  });
} else if (process.argv[1]?.endsWith("host.mjs")) {
  // Tests: the start message is the first line on stdin, session tokens the lines after it.
  const rl = createInterface({ input: process.stdin });
  const sessions = sessionAsker((m) => process.stdout.write(JSON.stringify(m) + "\n"));
  let started = false;
  rl.on("line", (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (started) return m?.type === "session" ? sessions.answer(m) : undefined;
    started = true;
    begin(m, sessions.ask);
  });
}
