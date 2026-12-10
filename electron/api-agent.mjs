// Hope's API agent (Claude or OpenAI with the user's own key) runs here, in an Electron utility
// process: inside Hope's own helper, so there's no extra program to ship or sign and nothing
// another program could start to borrow Hope's permissions. The core asks for one per chat
// (`apiAgent.start`, core/src/api_agent.rs); the key goes to it by message only, never in its
// environment, its command line, a window or the log. See agent-host/host.mjs.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { utilityProcess } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));
/** The agent, bundled with its libraries (`bun run agent-host`). */
export const hostFile = path.join(here, "..", "dist", "agent-host", "host.mjs");

const running = new Map(); // requestId -> the utility process

/** The agent's environment: Hope's, without anything that would point the AI libraries
 * somewhere else or bill another key. */
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(ANTHROPIC|OPENAI|AI_GATEWAY|VERCEL)_|^NODE_OPTIONS$|^HOPE_/.test(k)) continue;
    env[k] = v;
  }
  return env;
}

function fork(log) {
  const child = utilityProcess.fork(hostFile, [], { serviceName: "Hope agent", stdio: ["ignore", "ignore", "pipe"], env: cleanEnv() });
  let rest = "";
  child.stderr?.on("data", (d) => {
    const lines = (rest + String(d)).split("\n");
    rest = lines.pop() ?? "";
    for (const l of lines) if (l.trim()) log(l.startsWith("api-agent:") ? l : `api-agent: ${l}`);
  });
  return child;
}

/**
 * `apiAgent.start` from the core: starts the agent and tells it the core's one-time port and token
 * and the key (null when none is saved: it then says so when the chat is set up).
 * Hope's AI (provider "hope") has no key: the agent gets hope-server's address, and asks for a
 * session token (hope-server.mjs) before each request, by message; none is kept there.
 * @param {{requestId: string, port: number, token: string, provider: string}} m
 * @param {{keyFor: (provider: string) => Promise<string|null>, log: (s: string) => void,
 *   hope?: {url: string, token: () => Promise<string|null>} | null}} h
 */
export async function startApiAgent(m, { keyFor, log, hope = null }) {
  if (!fs.existsSync(hostFile)) return log(`api-agent: missing ${hostFile} (run \`bun run agent-host\`)`);
  const provider = String(m.provider);
  let key = null;
  if (provider !== "hope") {
    try {
      key = await keyFor(provider);
    } catch (e) {
      log(`api-agent: couldn't unlock the ${provider} key (${e.message})`);
    }
  }
  const child = fork(log);
  running.set(m.requestId, child);
  child.once("spawn", () => {
    child.postMessage({ port: m.port, token: m.token, key, ...(provider === "hope" && hope ? { baseURL: `${hope.url}/v1` } : {}) });
    key = null;
  });
  if (provider === "hope") {
    child.on("message", (msg) => {
      if (msg?.type !== "session") return;
      // None: signed out, or (reason "unreachable") Clerk couldn't be asked; the agent says which.
      Promise.resolve()
        .then(() => (hope ? hope.token() : null))
        .then(
          (value) => ({ value: value ?? null, reason: value ? null : "signed-out" }),
          (e) => {
            log(`api-agent: no Hope session token (${e?.message ?? "error"})`);
            return { value: null, reason: "unreachable" };
          },
        )
        .then((r) => child.postMessage({ type: "session", id: msg.id, ...r }));
    });
  }
  child.once("exit", (code) => {
    running.delete(m.requestId);
    if (code) log(`api-agent: ended (${code})`);
  });
}

/** `apiAgent.stop`: the core closed the chat's agent. It ends by itself when its connection
 * closes; one that doesn't is stopped. */
export function stopApiAgent(m) {
  const child = running.get(m.requestId);
  if (!child) return;
  setTimeout(() => {
    if (running.get(m.requestId) === child) child.kill();
  }, 3000).unref?.();
}

export function stopAllApiAgents() {
  for (const child of running.values()) child.kill();
  running.clear();
}

/**
 * The self-check, the whole way as for a chat: the bundled agent starts in a utility process, gets
 * a made-up key by message, connects with the token and says it's ready; set up without tools it
 * says so (not that no key is saved); and it ends by itself when its connection closes.
 */
export async function checkApiAgent(log) {
  if (!fs.existsSync(hostFile)) return `missing: ${hostFile}`;
  const keyed = await checkOnce(log, "anthropic", { keyFor: async () => "sk-ant-selfcheck-made-up-key" });
  if (keyed !== "starts") return keyed;
  // Hope's AI: no key; setting up a chat asks this process for a session token, by message.
  let asked = 0;
  const hope = { url: "http://127.0.0.1:9", token: async () => (asked++, "selfcheck-made-up-session") };
  const viaHope = await checkOnce(log, "hope", { keyFor: async () => null, hope });
  if (viaHope !== "starts") return `Hope's AI: ${viaHope}`;
  if (!asked) return "Hope's AI: never asked for a session token";
  return "starts, connects, gets its key or a session token, ends";
}

async function checkOnce(log, provider, h) {
  const token = randomBytes(16).toString("hex");
  const requestId = `selfcheck-${provider}`;
  const server = net.createServer();
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  let timer;
  const said = new Promise((resolve) => {
    timer = setTimeout(() => resolve("no answer in 20 s"), 20000);
    server.once("connection", (sock) => {
      let step = "token";
      createInterface({ input: sock }).on("line", (line) => {
        if (step === "token") {
          step = line === token ? "ready" : "done";
          if (step === "done") resolve("connected without the token");
          return;
        }
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (step === "ready" && m.event === "ready") {
          step = "configure";
          sock.write(JSON.stringify({ id: 1, method: "configure", params: { provider, model: "claude-opus-5-5", mcp: [] } }) + "\n");
        } else if (step === "configure" && m.id === 1) {
          step = "done";
          resolve(m.error === "no tools endpoint" ? "starts" : `set up said: ${m.error ?? "ok"}`);
          sock.end();
        }
      });
    });
  });
  await startApiAgent({ requestId, port: server.address().port, token, provider }, { ...h, log });
  let r = await said;
  clearTimeout(timer);
  server.close();
  // Its connection closed: it ends by itself.
  for (let i = 0; i < 50 && running.has(requestId); i++) await new Promise((ok) => setTimeout(ok, 100));
  if (running.has(requestId)) {
    running.get(requestId).kill();
    running.delete(requestId);
    if (r === "starts") r = "didn't end when its connection closed";
  }
  return r;
}
