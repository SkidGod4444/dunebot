"""Quitting ends the work too: when the app closes the core's input (it's quitting), a command an
agent is running is stopped with it, the processes it started included, not left running after Dune
Bot has gone. The test agent runs a made-up command that starts a long sleep in the background.
macOS and Linux. Usage: python3 -I core_quit_turn.py <core> <data-dir>"""
import json, os, queue, subprocess, sys, tempfile, threading, time
core, data = sys.argv[1], sys.argv[2]
work = tempfile.mkdtemp(prefix="dunebot-quit-")
pidfile = os.path.join(work, "sleep.pid")
results = []

def check(name, cond, extra=""):
    results.append(bool(cond)); print(f"{'PASS' if cond else 'FAIL'} {name} {extra}", flush=True)

def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    # A zombie no one has reaped yet is gone for this purpose.
    st = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return bool(st) and not st.startswith("Z")

env = dict(os.environ, DUNEBOT_DATA_DIR=data, DUNEBOT_APPROVAL_MIN_MS="0")
p = subprocess.Popen([core], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=open(os.path.join(data, "core-stderr.log"), "a"), env=env, text=True, bufsize=1)
q = queue.Queue()
threading.Thread(target=lambda: [q.put(json.loads(l)) for l in p.stdout], daemon=True).start()
n = 0
def call(method, **params):
    global n
    n += 1; i = n
    p.stdin.write(json.dumps({"id": i, "method": method, "params": params}) + "\n"); p.stdin.flush()
    end = time.time() + 30
    while time.time() < end:
        try: m = q.get(timeout=0.5)
        except queue.Empty: continue
        if m.get("id") == i: return m.get("result")
    return None

call("settings.set", action="run-command", mode="always")
tid = call("threads.create", agent="echo", cwd=work)["id"]
call("threads.send", id=tid, text=f"run sh -c 'sleep 300 & echo $! > {pidfile}; wait'")
end = time.time() + 20
while time.time() < end and not (os.path.exists(pidfile) and open(pidfile).read().strip()):
    time.sleep(0.1)
pid = int(open(pidfile).read().strip()) if os.path.exists(pidfile) else 0
check("the command is running (its background sleep started)", pid > 0 and alive(pid), f"pid {pid}")

# The app quits: it closes the core's input.
p.stdin.close()
try:
    p.wait(timeout=15)
    exited = True
except subprocess.TimeoutExpired:
    exited = False
check("the core exits", exited, f"code {p.returncode}")
end = time.time() + 5
while time.time() < end and pid and alive(pid):
    time.sleep(0.1)
gone = not (pid and alive(pid))
check("what the command started is stopped too, not left running", gone, f"pid {pid}")
if pid and not gone:
    os.kill(pid, 9)

print("ALL PASS" if all(results) else f"{results.count(False)} FAIL")
sys.exit(0 if all(results) else 1)
