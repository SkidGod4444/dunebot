"""Hope's API agent (Claude or OpenAI with the user's own key; core/src/api_agent.rs and
agent-host/host.mjs) through the real core, with this script playing the app: it starts the bundled
agent with plain Node when the core asks, as electron/api-agent.mjs does in a utility process, and
points it at stand-ins for Anthropic's and OpenAI's APIs (made-up keys, made-up chats):
 - the agent picker lists both, ready only once the app says a key is saved;
 - the core takes only the connection that says its one-time token;
 - Claude: streamed text; tools through the chat's MCP endpoint, the gate and its Allow card; the
   screen reaches the model as an image; the next message carries the chat so far; caching asked;
 - OpenAI: the same through the Responses API, the screen as an input image, not kept by OpenAI;
 - a bot can run on it, on Sonnet 5.5 or Haiku 5.5; the main agent stays on Settings' model, Opus 5.5
   by default, even on a bot; nothing goes that those models refuse;
 - the model comes from Settings (agent.anthropicModel), checked; Stop ends the turn and the chat
   goes on; the step cap stops a runaway and says so;
 - plain errors: no key saved, a refused key (401), an unknown model (404), a refusal;
 - a chat reopened after its agent was closed for being idle gets the conversation so far as text;
 - Hope's AI: listed only once the app mentions it, ready once someone is signed in; Claude's API
   through hope-server, a session token asked from the app at setup and before each request and
   sent as the key; Opus 5.5 whatever Settings says, a bot on its own model; hope-server's own
   sentences (402, a retried 503) shown as they are; signed out, or the sign-in service out of reach,
   nothing is sent and the chat says which;
 - the key goes only to its provider, in its header: never in the core's log or answers, the
   agent's log, or anything in the data folder.
Any system with Node. Usage: python3 -I core_api_agent_turn.py <core> <dist/agent-host/host.mjs> <data-dir>"""
import json, os, queue, shutil, socket, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
core, host, data = sys.argv[1], os.path.abspath(sys.argv[2]), sys.argv[3]
NODE = shutil.which("node")
results = []
RAW = []  # every line the core sent, both runs
KEYS = {"anthropic": "sk-ant-madeup-test-key-Qm7xT2vL9pR4wZ8nB3", "openai": "sk-madeup-openai-test-key-Hk3dJ6sV1bN5cX0q",
        "hope": "eyJmadeup.session-token.Tz4pW8kQ2"}
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

def check(name, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail and not ok else ""), flush=True)

# ---------------------------------------------------------------- the stand-ins for the two APIs
class Fake:
    """Answers each request with the next planned reply: ("text", words), ("tool", name, input),
    ("loop", name, input) (a tool call every time), ("slow", words) (one delta, then holds until
    released), ("refusal",), ("status", code[, message]). Hope's AI (hope-server) is Claude's API
    under /hope/v1."""
    def __init__(self):
        self.plans = {"anthropic": [], "openai": [], "hope": []}
        self.requests = []
        self.release = threading.Event()
        self.lock = threading.Lock()
        fake = self
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_POST(self):
                provider = ("hope" if self.path.startswith("/hope/") else "anthropic") if self.path.endswith("/messages") else "openai" if self.path.endswith("/responses") else None
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
                key_ok = (self.headers.get("x-api-key") == KEYS[provider]) if provider in ("anthropic", "hope") else (self.headers.get("authorization") == f"Bearer {KEYS['openai']}")
                with fake.lock:
                    plan = fake.plans.get(provider) or []
                    step = plan[0] if plan else ("text", "Out of script.")
                    if plan and step[0] != "loop": plan.pop(0)
                    fake.requests.append({"provider": provider, "path": self.path, "body": body, "key_ok": key_ok,
                                          "other_key": any(k in str(self.headers) for p, k in KEYS.items() if p != provider)})
                if step[0] == "status":
                    said = step[2] if len(step) > 2 else "made-up failure"
                    claude = {"type": "error", "error": {"type": "error", "message": said}}
                    msg = {"anthropic": claude, "hope": claude,
                           "openai": {"error": {"message": said, "type": "invalid_request_error", "code": None}}}[provider]
                    out = json.dumps(msg).encode()
                    self.send_response(step[1]); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(out))); self.end_headers()
                    self.wfile.write(out); return
                self.send_response(200); self.send_header("content-type", "text/event-stream"); self.end_headers()
                try: (openai_stream if provider == "openai" else anthropic_stream)(self.wfile, step, len(fake.requests), fake.release)
                except (BrokenPipeError, ConnectionResetError): pass  # stopped: the agent hung up
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}/v1"
        self.hope = f"http://127.0.0.1:{self.server.server_address[1]}/hope"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
    def plan(self, provider, *steps):
        with self.lock:
            self.plans[provider] = list(steps)
    def last(self, provider):
        return [r for r in self.requests if r["provider"] == provider][-1]

def sse(w, event, data):
    w.write(f"event: {event}\ndata: {json.dumps(data)}\n\n".encode()); w.flush()

def anthropic_stream(w, step, n, release):
    sse(w, "message_start", {"type": "message_start", "message": {"id": f"msg_{n}", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
        "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 1}}})
    stop = "end_turn"
    if step[0] in ("tool", "loop"):
        sse(w, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "id": f"toolu_{n}", "name": step[1], "input": {}}})
        sse(w, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": json.dumps(step[2])}})
        stop = "tool_use"
    elif step[0] == "refusal":
        sse(w, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
        stop = "refusal"
    else:
        sse(w, "content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}})
        words = step[1].split(" ")
        for i, word in enumerate(words):
            sse(w, "content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": word + " "}})
            if step[0] == "slow" and i == 0:
                release.wait(30)
    sse(w, "content_block_stop", {"type": "content_block_stop", "index": 0})
    sse(w, "message_delta", {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None}, "usage": {"output_tokens": 5}})
    sse(w, "message_stop", {"type": "message_stop"})

def openai_stream(w, step, n, release):
    sse(w, "response.created", {"type": "response.created", "response": {"id": f"resp_{n}", "created_at": 1764900000, "model": "gpt-6.2-astra", "service_tier": None}})
    if step[0] in ("tool", "loop"):
        args = json.dumps(step[2])
        item = {"type": "function_call", "id": f"fc_{n}", "call_id": f"call_{n}", "name": step[1], "arguments": ""}
        sse(w, "response.output_item.added", {"type": "response.output_item.added", "output_index": 0, "item": item})
        sse(w, "response.function_call_arguments.delta", {"type": "response.function_call_arguments.delta", "item_id": f"fc_{n}", "output_index": 0, "delta": args})
        sse(w, "response.output_item.done", {"type": "response.output_item.done", "output_index": 0, "item": dict(item, arguments=args, status="completed")})
    else:
        sse(w, "response.output_item.added", {"type": "response.output_item.added", "output_index": 0, "item": {"type": "message", "id": f"m_{n}"}})
        for word in step[1].split(" "):
            sse(w, "response.output_text.delta", {"type": "response.output_text.delta", "item_id": f"m_{n}", "output_index": 0, "delta": word + " "})
        sse(w, "response.output_item.done", {"type": "response.output_item.done", "output_index": 0, "item": {"type": "message", "id": f"m_{n}"}})
    sse(w, "response.completed", {"type": "response.completed", "response": {"incomplete_details": None, "usage": {"input_tokens": 10, "output_tokens": 5}}})

# ---------------------------------------------------------------- this script as the app
class App:
    def __init__(self, fake, idle=None):
        env = dict(os.environ, HOPE_DATA_DIR=data, HOPE_APPROVAL_MIN_MS="0")
        if idle: env["HOPE_IDLE_CLOSE_SECS"] = str(idle)
        self.fake = fake
        self.p = subprocess.Popen([core], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(data, "core-stderr.log"), "a"),
                                  env=env, text=True, encoding="utf-8", bufsize=1)
        self.q = queue.Queue(); self.n = 0
        self.keys = dict(KEYS); self.decision = "once"; self.cards = []; self.hosts = []; self.stops = []
        self.sessions = 0  # session tokens Hope's AI asked for
        self.session_answers = []  # the next answers, as (token, reason); then the saved one
        self.wrong_token = None  # on the next start: connect with a wrong token first, and say whether it was dropped
        def read():
            for line in self.p.stdout:
                RAW.append(line); self.q.put(json.loads(line))
        threading.Thread(target=read, daemon=True).start()
        self.wait(lambda m: m.get("event") == "ready", 10)
    def send(self, method, **params):
        self.n += 1
        self.p.stdin.write(json.dumps({"id": self.n, "method": method, "params": params}) + "\n"); self.p.stdin.flush()
        return self.n
    def call(self, method, **params):
        i = self.send(method, **params)
        m = self.wait(lambda m: m.get("id") == i, 60)
        if m and "error" in m: raise RuntimeError(m["error"])
        return m and m.get("result")
    def start_host(self, m):
        if self.wrong_token is not None:
            s = socket.create_connection(("127.0.0.1", m["port"]), timeout=10)
            s.sendall(b"not-the-token\n")
            try: self.wrong_token = s.recv(100) == b""
            except OSError: self.wrong_token = True
            s.close()
        hope = m["provider"] == "hope"
        h = subprocess.Popen([NODE, host], stdin=subprocess.PIPE, stdout=subprocess.PIPE if hope else subprocess.DEVNULL, stderr=open(os.path.join(data, "agent-stderr.log"), "a"))
        # As electron/api-agent.mjs: Hope's AI gets no key, only the server's address.
        start = {"port": m["port"], "token": m["token"], "key": None if hope else self.keys.get(m["provider"]), "baseURL": f"{self.fake.hope}/v1" if hope else self.fake.base}
        h.stdin.write((json.dumps(start) + "\n").encode()); h.stdin.flush()
        self.hosts.append(h)
        if not hope:
            h.stdin.close(); return
        # Session tokens on request, as main does (hope-server.mjs), until the agent ends.
        for line in h.stdout:
            ask = json.loads(line)
            if ask.get("type") != "session": continue
            self.sessions += 1
            value, reason = self.session_answers.pop(0) if self.session_answers else (self.keys.get("hope"), None)
            reply = {"type": "session", "id": ask["id"], "value": value, "reason": reason or (None if value else "signed-out")}
            try: h.stdin.write((json.dumps(reply) + "\n").encode()); h.stdin.flush()
            except (BrokenPipeError, OSError): break
    def wait(self, pred, timeout):
        end = time.time() + timeout
        while time.time() < end:
            try: m = self.q.get(timeout=0.5)
            except queue.Empty: continue
            ev = m.get("event")
            if ev == "apiAgent.start": threading.Thread(target=self.start_host, args=(m,), daemon=True).start()
            elif ev == "apiAgent.stop": self.stops.append(m["requestId"])
            elif ev == "screen.capture":
                self.send("screen.result", requestId=m["requestId"], data=PNG, mime="image/png", width=1, height=1, display={"x": 0, "y": 0, "width": 1, "height": 1})
            elif ev == "approval.request":
                self.cards.append(m); self.send("approvals.respond", id=m["approvalId"], decision=self.decision)
            if pred(m): return m
        return None
    def until(self, cond, timeout):
        """Handles what the core says until cond() holds."""
        end = time.time() + timeout
        while time.time() < end and not cond():
            self.wait(lambda m: True, 0.5)
        return cond()
    def turn(self, thread, text, timeout=60):
        self.call("threads.send", id=thread, text=text)
        return self.wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == thread, timeout) or {}
    def answer(self, thread):
        msgs = self.call("threads.get", id=thread)["messages"]
        return [m for m in msgs if m["role"] == "assistant"][-1]["text"]
    def close(self):
        self.p.stdin.close()
        try: self.p.wait(timeout=20)
        except subprocess.TimeoutExpired: self.p.kill()
        for h in self.hosts:
            try: h.wait(timeout=10)
            except subprocess.TimeoutExpired: h.kill()

def texts(messages):
    """[(role, text)] of a request's messages, text parts only."""
    out = []
    for m in messages:
        c = m.get("content")
        if isinstance(c, str): out.append((m["role"], c.strip())); continue
        t = " ".join(p.get("text", "") for p in c or [] if p.get("type") in ("text", "input_text", "output_text")).strip()
        out.append((m["role"], t))
    return out

if not NODE: sys.exit("needs node")
if not os.path.exists(host): sys.exit(f"missing {host}: run `bun run agent-host`")
fake = Fake()
app = App(fake)
cwd = tempfile.mkdtemp(prefix="hope-api-agent-")  # the chats' folder: not in the data folder, which is Hope's own

# The picker: both engines, ready once a key is saved.
rows = {a["id"]: a for a in app.call("agents.list")["agents"]}
check("picker: both API agents listed, not ready without a key", not rows.get("anthropic-api", {}).get("installed", True) and not rows.get("openai-api", {}).get("installed", True)
      and "Settings" in rows.get("anthropic-api", {}).get("note", ""), json.dumps(rows)[:300])
app.call("apiAgents.status", anthropic=True, openai=True)
rows = {a["id"]: a for a in app.call("agents.list")["agents"]}
check("picker: ready once the app says a key is saved", rows["anthropic-api"]["installed"] and rows["openai-api"]["installed"])
check("picker: no Hope's AI until the app mentions it (a build without hope-server never does)", "hope-ai" not in rows)
app.call("apiAgents.status", hope=False)
rows = {a["id"]: a for a in app.call("agents.list")["agents"]}
check("picker: Hope's AI listed once the app has a server, not ready until signed in", rows.get("hope-ai", {}).get("installed") is False and "Sign in" in rows.get("hope-ai", {}).get("note", ""), json.dumps(rows.get("hope-ai")))
app.call("apiAgents.status", hope=True)
rows = {a["id"]: a for a in app.call("agents.list")["agents"]}
check("picker: Hope's AI ready once the app says so; the keys' rows kept", rows["hope-ai"]["installed"] and rows["anthropic-api"]["installed"] and rows["openai-api"]["installed"])

# Claude: the screen, a file on Ask, an answer.
fake.plan("anthropic", ("tool", "look_at_screen", {}), ("tool", "write_file", {"path": "api-note.txt", "content": "made-up note\n"}), ("text", "Done: looked and wrote the note."))
app.wrong_token = False
t = app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"]
end = app.turn(t, "look at my screen, then write a note")
check("claude: the turn ends done", end.get("status") == "done", json.dumps(end))
check("core: a connection with the wrong token is dropped, the agent's is taken", app.wrong_token is True)
check("claude: the answer is streamed into the chat", app.answer(t).strip() == "Done: looked and wrote the note.", app.answer(t))
check("claude: write_file asked first (Allow card), then wrote", len(app.cards) == 1 and os.path.exists(os.path.join(cwd, "api-note.txt")))
reqs = [r for r in fake.requests if r["provider"] == "anthropic"]
check("claude: three requests, each with the key in its header only", len(reqs) == 3 and all(r["key_ok"] and not r["other_key"] for r in reqs))
first = reqs[0]["body"]
check("claude: the default model, streaming, caching asked", first.get("model") == "claude-opus-5-5" and first.get("stream") is True and first.get("cache_control") == {"type": "ephemeral"}, json.dumps({k: first.get(k) for k in ("model", "stream", "cache_control")}))
names = {x["name"] for x in first.get("tools", [])}
check("claude: Hope's tools only, from the chat's endpoint", {"look_at_screen", "write_file", "read_file"} <= names and not any(n.startswith(("bash", "computer", "web_")) for n in names), sorted(names)[:8])
check("claude: Hope's instructions as the system prompt", "Hope" in json.dumps(first.get("system", "")))
blocks = reqs[1]["body"]["messages"][-1]["content"][0]["content"]
check("claude: the screen reaches it as an image", any(b.get("type") == "image" and b["source"].get("media_type") == "image/png" and b["source"].get("data") == PNG for b in blocks), json.dumps(blocks)[:300])
fake.plan("anthropic", ("text", "Second answer."))
app.turn(t, "and again")
msgs = fake.last("anthropic")["body"]["messages"]
check("claude: the next message carries the chat so far, tool calls included", len(msgs) == 7 and texts(msgs)[0] == ("user", "look at my screen, then write a note") and texts(msgs)[-1] == ("user", "and again"), json.dumps(texts(msgs)))

# The model from Settings, checked.
try:
    app.call("prefs.set", key="agent.anthropicModel", value="claude opus; rm -rf")
    check("settings: a malformed model name is refused", False)
except RuntimeError:
    check("settings: a malformed model name is refused", True)
app.call("prefs.set", key="agent.anthropicModel", value="claude-sonnet-5-5")
fake.plan("anthropic", ("text", "Hi."))
t2 = app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"]
app.turn(t2, "hello")
check("settings: a new chat uses the model set, at the model's own effort", fake.last("anthropic")["body"].get("model") == "claude-sonnet-5-5"
      and "effort" not in (fake.last("anthropic")["body"].get("output_config") or {}))
app.call("prefs.set", key="agent.anthropicModel", value="")

# OpenAI through the Responses API.
fake.plan("openai", ("tool", "look_at_screen", {}), ("text", "I see one pixel."))
to = app.call("threads.create", agent="openai-api", cwd=cwd)["id"]
end = app.turn(to, "what's on my screen")
oreqs = [r for r in fake.requests if r["provider"] == "openai"]
check("openai: the turn ends done with the answer", end.get("status") == "done" and app.answer(to).strip() == "I see one pixel.", json.dumps(end) + " " + app.answer(to))
check("openai: the Responses API, its default model, the key in its header only", len(oreqs) == 2 and all(r["path"].endswith("/responses") and r["key_ok"] and not r["other_key"] for r in oreqs)
      and oreqs[0]["body"].get("model") == "gpt-6.2-astra")
check("openai: asked not to keep the chat (store: false)", all(r["body"].get("store") is False for r in oreqs), json.dumps([r["body"].get("store") for r in oreqs]))
outs = [i for i in oreqs[1]["body"].get("input", []) if i.get("type") == "function_call_output"]
check("openai: the screen reaches it as an input image", bool(outs) and f"data:image/png;base64,{PNG}" in json.dumps(outs), json.dumps(outs)[:300])

# Stop: the turn ends cancelled; the chat goes on.
fake.release.clear()
fake.plan("anthropic", ("slow", "Working on a long answer"), ("text", "After the stop."))
app.call("threads.send", id=t, text="write me something long")
# Once the first words are in the chat (the agent has them), stop.
streamed = app.wait(lambda m: m.get("event") != "turn.ended" and "Working" in json.dumps(m), 30)
app.call("threads.cancel", id=t)
end = app.wait(lambda m: m.get("event") == "turn.ended" and m.get("threadId") == t, 20) or {}
fake.release.set()
check("stop: the turn ends cancelled", streamed is not None and end.get("status") == "cancelled", json.dumps(end))
end = app.turn(t, "next")
msgs = texts(fake.last("anthropic")["body"]["messages"])
check("stop: the chat goes on, with what was said before the stop", end.get("status") == "done" and ("assistant", "Working") in msgs and msgs[-1] == ("user", "next"), json.dumps(msgs[-4:]))

# Errors in plain words, never the key.
fake.plan("anthropic", ("status", 401))
t3 = app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"]
end = app.turn(t3, "hello")
check("error: a refused key says so", end.get("status") == "error" and end.get("error") == "Anthropic refused the API key (401). Check it in Settings › AI.", json.dumps(end))
fake.plan("openai", ("status", 404))
end = app.turn(app.call("threads.create", agent="openai-api", cwd=cwd)["id"], "hello")
check("error: an unknown model says so", end.get("error") == "OpenAI doesn't know that model (404). Check the model name in Settings › AI.", json.dumps(end))
fake.plan("anthropic", ("refusal",))
end = app.turn(app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"], "hello")
check("error: a refusal says so", end.get("status") == "error" and end.get("error") == "Anthropic declined to answer this one.", json.dumps(end))
app.keys["openai"] = None
before = len(fake.requests)
end = app.turn(app.call("threads.create", agent="openai-api", cwd=cwd)["id"], "hello")
check("error: no key saved says where to add one, and nothing is sent", end.get("status") == "error" and "No OpenAI API key is saved. Add one in Settings › AI." in (end.get("error") or "") and len(fake.requests) == before, json.dumps(end))
app.keys["openai"] = KEYS["openai"]

# Hope's AI: Claude's API through hope-server, a fresh session token per request as the key.
app.call("prefs.set", key="agent.anthropicModel", value="claude-sonnet-5-5")
fake.plan("hope", ("tool", "look_at_screen", {}), ("text", "Hope's AI looked."))
asked = app.sessions
th = app.call("threads.create", agent="hope-ai", cwd=cwd)["id"]
end = app.turn(th, "look at my screen on Hope's AI")
hreqs = [r for r in fake.requests if r["provider"] == "hope"]
check("hope's ai: the turn ends done with the answer", end.get("status") == "done" and app.answer(th).strip() == "Hope's AI looked.", json.dumps(end) + " " + app.answer(th))
check("hope's ai: Claude's API at hope-server, the session token in the key header, no API key sent", len(hreqs) == 2 and all(r["path"] == "/hope/v1/messages" and r["key_ok"] and not r["other_key"] for r in hreqs),
      json.dumps([(r["path"], r["key_ok"], r["other_key"]) for r in hreqs]))
check("hope's ai: a session token asked when the chat is set up, then for each request", app.sessions - asked == 3, f"asked {app.sessions - asked}")
check("hope's ai: Opus 5.5 whatever Settings › AI says, streaming, caching asked", hreqs[0]["body"].get("model") == "claude-opus-5-5" and hreqs[0]["body"].get("stream") is True
      and hreqs[0]["body"].get("cache_control") == {"type": "ephemeral"}, json.dumps({k: hreqs[0]["body"].get(k) for k in ("model", "stream", "cache_control")}))
app.call("prefs.set", key="agent.anthropicModel", value="")
hbot = app.call("bots.save", name="Scout", role="Looks things up.", engine="hope-ai", model="claude-haiku-5-5")
fake.plan("hope", ("text", "Scout here."))
app.turn(app.call("threads.create", agent=hbot["id"], cwd=cwd)["id"], "hello scout")
check("hope's ai: a bot on its own model, at medium effort", fake.last("hope")["body"].get("model") == "claude-haiku-5-5"
      and (fake.last("hope")["body"].get("output_config") or {}).get("effort") == "medium", json.dumps(fake.last("hope")["body"].get("model")))
SHORT = "You're out of Hope credits. Add a card in Settings › Account to keep going."
fake.plan("hope", ("status", 402, SHORT))
end = app.turn(app.call("threads.create", agent="hope-ai", cwd=cwd)["id"], "hello")
check("hope's ai: hope-server's own sentence (402), as it is", end.get("status") == "error" and end.get("error") == SHORT, json.dumps(end))
fake.plan("hope", ("status", 401))
end = app.turn(app.call("threads.create", agent="hope-ai", cwd=cwd)["id"], "hello")
check("hope's ai: a token hope-server refuses (401) says to sign in", end.get("error") == "Sign in to Hope (Settings › Account) to use Hope's AI.", json.dumps(end))
CANT = "Hope couldn't reach its sign-in service to check your account. Check your connection and try again."
SIGN = "Sign in to Hope (Settings › Account) to use Hope's AI."
fake.plan("hope", *[("status", 503, "Hope can't check your credits right now. Try again in a minute.")] * 3)
before = len(fake.requests)
end = app.turn(app.call("threads.create", agent="hope-ai", cwd=cwd)["id"], "hello", timeout=90)
check("hope's ai: a 503 is tried three times, then hope-server's own sentence", end.get("error") == "Hope can't check your credits right now. Try again in a minute." and len(fake.requests) - before == 3,
      f"{json.dumps(end)} requests {len(fake.requests) - before}")
def no_token(name, answers, want):
    app.session_answers = list(answers)
    before = len(fake.requests)
    end = app.turn(app.call("threads.create", agent="hope-ai", cwd=cwd)["id"], "hello")
    app.session_answers = []
    check(f"hope's ai: {name}: nothing is sent and the chat says so", end.get("status") == "error" and want in (end.get("error") or "") and len(fake.requests) == before, json.dumps(end))
no_token("signed out", [(None, "signed-out")], SIGN)
no_token("sign-in service out of reach (not 'sign in')", [(None, "unreachable")], CANT)
no_token("signed out after the chat was set up", [(KEYS["hope"], None), (None, "signed-out")], SIGN)
no_token("sign-in service lost after the chat was set up", [(KEYS["hope"], None), (None, "unreachable")], CANT)

# A bot on Claude with the key: its role reaches the model, its chat runs like any other.
bot = app.call("bots.save", name="Helper", role="Answers in one short line, Lime-2290.", engine="anthropic-api")
fake.plan("anthropic", ("text", "Bot answer."))
end = app.turn(app.call("threads.create", agent=bot["id"], cwd=cwd)["id"], "hello bot")
check("bot: runs on the API agent, its role in the instructions", end.get("status") == "done" and "Lime-2290" in json.dumps(fake.last("anthropic")["body"].get("system", "")), json.dumps(end))

# Working agents (bots) run on Sonnet 5.5 or Haiku 5.5; the main agent and the user's chats on Settings'.
check("bot: Sonnet 5.5 unless picked otherwise", bot.get("model") == "claude-sonnet-5-5" and fake.last("anthropic")["body"].get("model") == "claude-sonnet-5-5",
      f"{bot.get('model')} {fake.last('anthropic')['body'].get('model')}")
effort = lambda: (fake.last("anthropic")["body"].get("output_config") or {}).get("effort")
check("bot: asks for medium effort (Sonnet 5.5 would think at high)", effort() == "medium", json.dumps(fake.last("anthropic")["body"].get("output_config")))
quick = app.call("bots.save", name="Quick", role="Checks one thing.", engine="anthropic-api", model="claude-haiku-5-5")
qchat = app.call("threads.create", agent=quick["id"], cwd=cwd)["id"]
fake.plan("anthropic", ("text", "Quick answer."))
app.turn(qchat, "hello quick")
check("bot: Haiku 5.5 when picked", fake.last("anthropic")["body"].get("model") == "claude-haiku-5-5", fake.last("anthropic")["body"].get("model"))
try:
    app.call("bots.save", name="Big", role="x", engine="anthropic-api", model="claude-opus-5-5")
    check("bot: a model other than Sonnet 5.5 or Haiku 5.5 is refused", False)
except RuntimeError:
    check("bot: a model other than Sonnet 5.5 or Haiku 5.5 is refused", True)
# Made the main agent mid-conversation: its next message is on Settings' model, from a new agent
# handed the chat so far (the running one was started on Haiku).
hosts = len(app.hosts)
app.call("threads.main", id=qchat)
fake.plan("anthropic", ("text", "Main answer."))
app.turn(qchat, "now as the main agent")
body = fake.last("anthropic")["body"]
check("main agent: Settings' model (Opus 5.5) even on a Haiku bot, from its next message, the chat so far kept, the model's own effort",
      body.get("model") == "claude-opus-5-5" and "effort" not in (body.get("output_config") or {}) and len(app.hosts) == hosts + 1 and texts(body["messages"])[:2] == [("user", "hello quick"), ("assistant", "Quick answer.")],
      f"{body.get('model')} hosts +{len(app.hosts) - hosts} {json.dumps(texts(body['messages']))[:200]}")
app.call("threads.main", id=app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"])
fake.plan("anthropic", ("text", "Back."))
app.turn(qchat, "and now?")
check("main agent moved away: the bot's chat is back on Haiku 5.5, at medium effort", fake.last("anthropic")["body"].get("model") == "claude-haiku-5-5" and effort() == "medium", fake.last("anthropic")["body"].get("model"))
app.call("bots.save", id=quick["id"], name="Quick", role="Checks one thing.", engine="anthropic-api", model="claude-sonnet-5-5")
hosts = len(app.hosts)
fake.plan("anthropic", ("text", "On Sonnet."))
app.turn(qchat, "and after the edit?")
check("bot: its model changed, its open chat follows at the next message", fake.last("anthropic")["body"].get("model") == "claude-sonnet-5-5" and len(app.hosts) == hosts + 1,
      f"{fake.last('anthropic')['body'].get('model')} hosts +{len(app.hosts) - hosts}")
cards = len(app.cards)
fake.plan("anthropic", ("tool", "look_at_screen", {}), ("text", "Same agent."))
app.turn(qchat, "look once more")
blocks = json.dumps(fake.last("anthropic")["body"]["messages"][-1])
check("bot: no change, the same agent; it looks at the screen without a card (the live check asks this)",
      len(app.hosts) == hosts + 1 and len(app.cards) == cards and PNG in blocks, f"hosts +{len(app.hosts) - hosts} cards +{len(app.cards) - cards} image {PNG in blocks}")
# What Sonnet 5.5 and Haiku 5.5 refuse (a 400) is never sent: sampling settings, forced tools, thinking off.
sent = [r["body"] for r in fake.requests if r["provider"] == "anthropic"]
bad = sorted({k for b in sent for k in ("temperature", "top_p", "top_k") if k in b}
             | {"tool_choice " + json.dumps(b["tool_choice"]) for b in sent if b.get("tool_choice", {}).get("type") in ("any", "tool")}
             | {"thinking " + json.dumps(b["thinking"]) for b in sent if (b.get("thinking") or {}).get("type") in ("disabled", "enabled")})
check("requests: nothing Sonnet 5.5 or Haiku 5.5 would refuse", not bad, ", ".join(bad))

# The step cap: a model that never stops calling tools is stopped, and the chat says so.
fake.plan("anthropic", ("loop", "list_folder", {"path": "."}))
before = len(fake.requests)
t4 = app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"]
end = app.turn(t4, "list forever", timeout=180)
check("step cap: stopped after 40 steps, saying so", end.get("status") == "done" and len(fake.requests) - before == 40 and "Stopped after 40 steps" in app.answer(t4), f"{json.dumps(end)} requests {len(fake.requests) - before}")
app.close()

# A chat reopened after its agent closed for being idle: the conversation so far, as text.
app = App(fake, idle=2)
app.call("apiAgents.status", anthropic=True, openai=True)
fake.plan("anthropic", ("text", "Noted: Papaya-31."), ("text", "It was Papaya-31."))
t5 = app.call("threads.create", agent="anthropic-api", cwd=cwd)["id"]
app.turn(t5, "remember the word Papaya-31")
host1 = app.hosts[-1]
told = app.until(lambda: len(app.stops) == 1, 30)
try: host1.wait(timeout=10)
except subprocess.TimeoutExpired: pass
check("idle: the core closes the agent and tells the app, and it ends", told and host1.poll() is not None, f"stops {app.stops} exit {host1.poll()}")
end = app.turn(t5, "what was the word?")
msgs = texts(fake.last("anthropic")["body"]["messages"])
check("idle: a new agent gets the chat so far as text", end.get("status") == "done" and len(app.hosts) == 2
      and msgs == [("user", "remember the word Papaya-31"), ("assistant", "Noted: Papaya-31."), ("user", "what was the word?")], json.dumps(msgs))
app.close()

# The keys: only ever in the header to their own provider.
leaks = []
for name in ("core-stderr.log", "agent-stderr.log"):
    s = open(os.path.join(data, name), encoding="utf-8", errors="replace").read()
    leaks += [f"{name}: {p}" for p, k in KEYS.items() if k in s]
for root, _, files in os.walk(data):
    for f in files:
        b = open(os.path.join(root, f), "rb").read()
        leaks += [f"{f}: {p}" for p, k in KEYS.items() if k.encode() in b]
check("keys: never in the logs or the data folder", not leaks, ", ".join(sorted(set(leaks))))
# Nor the chat: the agent's log (kept in the app's log file) and the core's hold no prompt, answer or tool output.
CHAT = ["look at my screen", "made-up note", "Scout here", "hello scout", "Papaya-31", "write me something long", "Working on", "list forever", "one pixel", PNG[:24]]
said = [f"{name}: {w!r}" for name in ("core-stderr.log", "agent-stderr.log") for w in CHAT
        if w in open(os.path.join(data, name), encoding="utf-8", errors="replace").read()]
check("chat: never in the agent's or the core's log", not said, ", ".join(said))
check("keys: never in the core's answers or events", not any(k in "".join(RAW) for k in KEYS.values()))
print(f"{sum(results)}/{len(results)} passed", flush=True)
sys.exit(0 if all(results) else 1)
