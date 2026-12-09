"""Hope's API agent against the real Anthropic and OpenAI APIs, with your own keys, the way the app
runs it: this script plays the app, starts the bundled agent with plain Node when the core asks, and
hands it the key over stdin (never an environment variable or a command line). Billed to your account:
a few small requests per provider. Made-up prompts only; the screen it "sees" is a made-up 1x1 picture.
Checks, per provider with a key: a plain answer; a tool call (look_at_screen) whose picture the model
reads; the key never in the core's log or answers, the agent's log, or the data folder. With an
Anthropic key, the same two for a bot on each working model (Sonnet 5.5, Haiku 5.5), and that the
main chat and each bot were started on their own model, the bots at medium effort (the agent's log).
Usage: python3 -I scripts/check_api_agent_live.py <core> <dist/agent-host/host.mjs> <key-file> [<key-file> …] <out-dir>
<key-file>: .env files holding ANTHROPIC_API_KEY=… and/or OPENAI_API_KEY=…; read here, never printed.
Models: the defaults (claude-opus-5-5, gpt-6.2-astra), or HOPE_LIVE_ANTHROPIC_MODEL / HOPE_LIVE_OPENAI_MODEL."""
import json, os, queue, shutil, subprocess, sys, tempfile, threading, time
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
core, host, key_files, out = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3:-1], sys.argv[-1]

def key_named(name):
    for f in key_files:
        for l in open(f, encoding="utf-8"):
            if l.strip().startswith(f"{name}="):
                return l.split("=", 1)[1].strip().strip("'\"")
    return None

KEYS = {p: k for p, k in (("anthropic", key_named("ANTHROPIC_API_KEY")), ("openai", key_named("OPENAI_API_KEY"))) if k}
if not KEYS: raise SystemExit("no ANTHROPIC_API_KEY or OPENAI_API_KEY in those files")
NODE = shutil.which("node")
if not NODE: raise SystemExit("needs node")
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
data = os.path.join(out, "data"); os.makedirs(data, exist_ok=True)
cwd = tempfile.mkdtemp(prefix="hope-api-live-")
p = subprocess.Popen([core], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(out, "core-stderr.log"), "w"),
                     env=dict(os.environ, HOPE_DATA_DIR=data, HOPE_APPROVAL_MIN_MS="0"), text=True, encoding="utf-8", bufsize=1)
q = queue.Queue(); raw = []; hosts = []; captures = []; results = []
def read():
    for line in p.stdout:
        raw.append(line); q.put(json.loads(line))
threading.Thread(target=read, daemon=True).start()
n = 0
def send(method, **params):
    global n
    n += 1
    p.stdin.write(json.dumps({"id": n, "method": method, "params": params}) + "\n"); p.stdin.flush()
    return n
def start_host(m):
    h = subprocess.Popen([NODE, host], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=open(os.path.join(out, "agent-stderr.log"), "a"))
    h.stdin.write((json.dumps({"port": m["port"], "token": m["token"], "key": KEYS.get(m["provider"])}) + "\n").encode()); h.stdin.close()
    hosts.append(h)
def wait(pred, timeout):
    end = time.time() + timeout
    while time.time() < end:
        try: m = q.get(timeout=0.5)
        except queue.Empty: continue
        ev = m.get("event")
        if ev == "apiAgent.start": threading.Thread(target=start_host, args=(m,), daemon=True).start()
        elif ev == "screen.capture":
            captures.append(m)
            send("screen.result", requestId=m["requestId"], data=PNG, mime="image/png", width=1, height=1, display={"x": 0, "y": 0, "width": 1, "height": 1})
        elif ev == "approval.request": send("approvals.respond", id=m["approvalId"], decision="deny")
        if pred(m): return m
    return None
def call(method, **params):
    i = send(method, **params)
    m = wait(lambda m: m.get("id") == i, 60) or {}
    if "error" in m: raise RuntimeError(m["error"])
    return m.get("result")
def turn(t, text):
    started = time.time()
    call("threads.send", id=t, text=text)
    end = wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == t, 240) or {}
    msgs = call("threads.get", id=t)["messages"]
    answer = ([m["text"] for m in msgs if m["role"] == "assistant"] or [""])[-1].strip()
    return end, answer, time.time() - started
def check(name, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)

wait(lambda m: m.get("event") == "ready", 10)
call("apiAgents.status", anthropic="anthropic" in KEYS, openai="openai" in KEYS)
def chats():
    for provider in KEYS:
        model = os.environ.get(f"HOPE_LIVE_{provider.upper()}_MODEL")
        if model: call("prefs.set", key=f"agent.{provider}Model", value=model)
        yield ("Claude" if provider == "anthropic" else "OpenAI"), call("threads.create", agent=f"{provider}-api", cwd=cwd)["id"]
    # Working agents: a bot on each model they may run on (core/src/api_agent.rs, BOT_MODELS).
    if "anthropic" in KEYS:
        for model, shown in (("claude-sonnet-5-5", "Sonnet 5.5"), ("claude-haiku-5-5", "Haiku 5.5")):
            bot = call("bots.save", name=f"Live {shown}", role="Answers in as few words as it can.", engine="anthropic-api", model=model)
            yield f"Bot on {shown}", call("threads.create", agent=bot["id"], cwd=cwd)["id"]
for name, t in chats():
    end, answer, secs = turn(t, "Reply with exactly the word Kiwi-4417 and nothing else.")
    check(f"{name}: a plain answer", end.get("status") == "done" and "Kiwi-4417" in answer, f"{secs:.1f} s, {end.get('error') or answer[:80]!r}")
    before = len(captures)
    end, answer, secs = turn(t, "Use look_at_screen once, then tell me how many pixels wide the picture is. Answer with just the number.")
    check(f"{name}: looks at the (made-up) screen and reads the picture", end.get("status") == "done" and len(captures) > before and "1" in answer,
          f"{secs:.1f} s, {len(captures) - before} look(s), {end.get('error') or answer[:80]!r}")
p.stdin.close(); p.wait(timeout=20)
for h in hosts:
    try: h.wait(timeout=10)
    except subprocess.TimeoutExpired: h.kill()
if "anthropic" in KEYS:
    agent_log = open(os.path.join(out, "agent-stderr.log"), encoding="utf-8", errors="replace").read()
    main_model = os.environ.get("HOPE_LIVE_ANTHROPIC_MODEL") or "claude-opus-5-5"
    started = [f"anthropic {m}{e}:" for m, e in ((main_model, ""), ("claude-sonnet-5-5", " (medium effort)"), ("claude-haiku-5-5", " (medium effort)"))]
    found = [s for s in started if f"api-agent: {s}" in agent_log]
    check("models: the chat on Settings' model, each bot on its own at medium effort", found == started, ", ".join(found))
leaks = [f for f in ("core-stderr.log", "agent-stderr.log") if any(k in open(os.path.join(out, f), encoding="utf-8", errors="replace").read() for k in KEYS.values())]
for root, _, files in os.walk(data):
    leaks += [f for f in files if any(k.encode() in open(os.path.join(root, f), "rb").read() for k in KEYS.values())]
check("keys: never in the logs, the core's answers or the data folder", not leaks and not any(k in "".join(raw) for k in KEYS.values()), ", ".join(leaks))
print(f"{sum(results)}/{len(results)} passed. Logs (no keys): {out}", flush=True)
sys.exit(0 if all(results) else 1)
