//! Shared state and the one gate every agent action passes through.

use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

use anyhow::{anyhow, bail};
use serde_json::{json, Value};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::{
    agent::Codemax,
    policy::{self, Action, Mode},
    protocol::Out,
    store::{now_ms, Message, Store, Thread},
};

/// How long an approval card waits before the action is dropped.
const APPROVAL_WAIT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Once,
    Chat,
    Deny,
}

struct Pending {
    tx: oneshot::Sender<Decision>,
    thread_id: String,
    shown: std::time::Instant,
}

/// An "allow" that arrives sooner than this after the card appeared is refused (the card stays
/// open): a keystroke or click meant for another app must not approve a command nobody read.
fn min_read_time() -> Duration {
    let ms = std::env::var("HOPE_APPROVAL_MIN_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(500);
    Duration::from_millis(ms)
}

/// `setup.done`: the first-run setup (permissions, speech model) was finished.
/// `setup.folders`: what macOS answered for Desktop/Documents/Downloads ("Desktop:granted,…").
/// `setup.asked`: what macOS has answered for the mic and notifications ("mic:granted,…"): setup opens
/// again only if it forgets one of those (electron/setup-needed.mjs).
/// `bar.place`: where the bar opens when you ask for it ("bottom", "top", "pointer").
/// `voice.speak`: "0" stops answers from being read aloud (the answer card's speaker button).
/// `voice.engine`: "local" listens and reads aloud on this computer even when a Sarvam key is saved.
/// `keys.chord`: the keys that tap/hold on macOS ("opt-cmd" ⌥⌘ by default, "ctrl-opt", "ctrl-cmd", "right-cmd").
/// `dictation`: "off" stops Right ⌥ held alone from typing what you say (macOS; unset is on).
/// `look.theme`: Hope's colours: unset is dark; "light", or "system" to follow the computer.
/// `dictation.key`: the key dictation listens for (dictation::CHOICES; unset is Right ⌥ / Right Ctrl).
/// `updates.check`: "off" stops the app asking GitHub once a day for a newer version (unset is on).
/// `updates.latest`: the newer version GitHub last named ("0.2.0"), "" when there's none.
/// `crew`: your agents as characters on the screen's edge: "right" (unset), "left" or "off".
pub const PREFS: [&str; 17] = [
    "agent",
    "agent.anthropicModel",
    "agent.openaiModel",
    "bar.thread",
    "setup.done",
    "setup.folders",
    "setup.asked",
    "bar.place",
    "voice.speak",
    "voice.engine",
    "keys.chord",
    crate::dictation::PREF,
    "look.theme",
    crate::dictation::KEY_PREF,
    "updates.check",
    "updates.latest",
    "crew",
];

/// "0.2.0": three numbers and two dots, nothing else.
fn is_version(v: &str) -> bool {
    let parts: Vec<&str> = v.split('.').collect();
    parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.len() <= 4 && p.bytes().all(|b| b.is_ascii_digit()))
}

pub struct App {
    pub out: Out,
    store: Mutex<Store>,
    pub data_dir: PathBuf,
    mcp_port: OnceLock<u16>,
    tokens: Mutex<HashMap<String, String>>,
    pending: Mutex<HashMap<String, Pending>>,
    grants: Mutex<HashSet<(String, Action)>>,
    last_msg: Mutex<HashMap<String, String>>,
    stops: Mutex<HashMap<String, Arc<tokio::sync::Notify>>>,
    pub last_used: Mutex<HashMap<String, std::time::Instant>>,
    pub busy: Mutex<HashSet<String>>,
    pub voice: crate::voice::Voice,
    /// The Sarvam key, in memory only (sarvam.rs).
    pub sarvam: crate::sarvam::Sarvam,
    pub deepgram: crate::deepgram::Deepgram,
    /// Voice through hope-server (hope_voice.rs), shared with Sarvam's and Deepgram's clients.
    pub hope_voice: Arc<crate::hope_voice::HopeVoice>,
    /// What the user's Hope account allows, in a build with Hope's server (hope_gate.rs).
    pub hope_gate: Arc<crate::hope_gate::HopeGate>,
    /// The user's phone, through their Telegram bot (telegram.rs).
    pub phone: crate::telegram::Phone,
    pub cancelled: Mutex<HashSet<String>>,
    pub sessions: tokio::sync::Mutex<HashMap<String, Arc<Codemax>>>,
    /// The newest fix each chat's agent has been given, so a fix made mid-chat reaches it once.
    pub fixes_sent: Mutex<HashMap<String, i64>>,
    /// Pictures of the screen asked of the app (Electron takes them), by request id.
    captures: Mutex<HashMap<String, oneshot::Sender<Result<Value, String>>>>,
    locations: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    /// Apple Calendar and Reminders requests the app is answering (macapps/calendar.rs).
    calendars: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    /// Clicks asked of the app (it holds macOS's Accessibility permission), by request id.
    inputs: Mutex<HashMap<String, oneshot::Sender<Result<String, String>>>>,
    /// The user's selection, asked of the app (tools/selection.rs), by request id.
    selections: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    /// Each chat's latest picture of the screen: where it lies on the screen, so a click can be given
    /// as a point in it.
    pub shots: Mutex<HashMap<String, crate::tools::Shot>>,
    /// The user's connected accounts (connectors/).
    pub connectors: crate::connectors::Connectors,
    /// Clipboard requests the app is answering (tools/clipboard.rs).
    clipboards: Mutex<HashMap<String, oneshot::Sender<Value>>>,
}

pub fn new_id() -> String {
    Uuid::new_v4().simple().to_string()
}

fn new_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

/// Constant-time comparison for bearer tokens.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// A mascot's look (ui/src/mascot): about 1 to 3 KB; anything this big isn't one.
pub const LOOK_MAX: usize = 16 * 1024;

impl App {
    pub fn new(out: Out, store: Store, data_dir: PathBuf) -> Self {
        let hope_voice = Arc::new(crate::hope_voice::HopeVoice::new(out.clone()));
        let hope_gate = Arc::new(crate::hope_gate::HopeGate::new(out.clone()));
        // News from the account (credits arrived, a plan started) lets voice ask the server again.
        let held = hope_voice.clone();
        hope_gate.when_changed(move || held.lift_refusal());
        let app = Self {
            out,
            store: Mutex::new(store),
            data_dir,
            mcp_port: OnceLock::new(),
            tokens: Mutex::new(HashMap::new()),
            pending: Mutex::new(HashMap::new()),
            grants: Mutex::new(HashSet::new()),
            last_msg: Mutex::new(HashMap::new()),
            stops: Mutex::new(HashMap::new()),
            last_used: Mutex::new(HashMap::new()),
            voice: Default::default(),
            sarvam: Default::default(),
            deepgram: Default::default(),
            hope_voice,
            hope_gate,
            phone: Default::default(),
            busy: Mutex::new(HashSet::new()),
            cancelled: Mutex::new(HashSet::new()),
            sessions: tokio::sync::Mutex::new(HashMap::new()),
            fixes_sent: Mutex::new(HashMap::new()),
            captures: Mutex::new(HashMap::new()),
            locations: Mutex::new(HashMap::new()),
            calendars: Mutex::new(HashMap::new()),
            selections: Mutex::new(HashMap::new()),
            inputs: Mutex::new(HashMap::new()),
            shots: Mutex::new(HashMap::new()),
            connectors: Default::default(),
            clipboards: Mutex::new(HashMap::new()),
        };
        let _ = app.sarvam.hope.set(app.hope_voice.clone());
        let _ = app.deepgram.hope.set(app.hope_voice.clone());
        app
    }

    /// Asks the app for a picture of the screen under the pointer. The core can't take one itself:
    /// the app holds the Screen Recording permission. The picture is never stored or logged.
    pub async fn capture_screen(&self) -> Result<Value, String> {
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        self.captures.lock().unwrap().insert(id.clone(), tx);
        self.out.event("screen.capture", json!({ "requestId": id }));
        let answer = tokio::time::timeout(std::time::Duration::from_secs(15), rx).await;
        self.captures.lock().unwrap().remove(&id);
        match answer {
            Ok(Ok(r)) => r,
            _ => Err("Hope couldn't take a picture of the screen: the app didn't answer.".into()),
        }
    }

    /// Asks the app where the computer is (the app holds the system's location permission). Nothing
    /// here logs the place. The app waits for the system's own "allow?" box itself (up to 30 s), so this
    /// waits longer.
    pub async fn find_location(&self) -> Option<Value> {
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        self.locations.lock().unwrap().insert(id.clone(), tx);
        self.out.event("location.request", json!({ "requestId": id }));
        let answer = tokio::time::timeout(std::time::Duration::from_secs(60), rx).await;
        self.locations.lock().unwrap().remove(&id);
        answer.ok().and_then(Result::ok)
    }

    /// The app's answer to `location.request`. Single use; an unknown id is refused.
    pub fn location_result(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.locations.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such location request"))?;
        let _ = tx.send(p.clone());
        Ok(json!({ "ok": true }))
    }

    /// Asks the app to fetch from or save to Apple Calendar or Reminders (EventKit, in the app, which
    /// holds macOS's permission). `req` has `op` and its fields. The app may first wait for macOS's
    /// own "allow access?" box (up to 60 s), so this waits longer. The answer has `status`: "ok",
    /// "denied", "restricted", "write-only", "asking", "unsupported" or "error".
    pub async fn calendar(&self, mut req: Value) -> Result<Value, String> {
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        self.calendars.lock().unwrap().insert(id.clone(), tx);
        req["requestId"] = json!(id);
        self.out.event("calendar.request", req);
        let answer = tokio::time::timeout(std::time::Duration::from_secs(90), rx).await;
        self.calendars.lock().unwrap().remove(&id);
        match answer {
            Ok(Ok(v)) => Ok(v),
            _ => Err("The app didn't answer for Calendar in 90 s.".into()),
        }
    }

    /// The app's answer to `calendar.request`. Single use; an unknown id is refused.
    pub fn calendar_result(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.calendars.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such calendar request"))?;
        let _ = tx.send(p.clone());
        Ok(json!({ "ok": true }))
    }

    /// Asks the app to read or write the clipboard (tools/clipboard.rs; Electron's clipboard, on every
    /// system). `req` has `op`: "read" or "write" (with `text`). macOS may first ask the user whether
    /// Hope may paste from other apps, so this waits a while.
    pub async fn clipboard(&self, req: Value) -> Result<Value, String> {
        self.clipboard_within(req, std::time::Duration::from_secs(60)).await
    }

    /// `clipboard`, waiting at most `wait` for the app's answer.
    pub async fn clipboard_within(&self, mut req: Value, wait: std::time::Duration) -> Result<Value, String> {
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        self.clipboards.lock().unwrap().insert(id.clone(), tx);
        req["requestId"] = json!(id);
        self.out.event("clipboard.request", req);
        let answer = tokio::time::timeout(wait, rx).await;
        self.clipboards.lock().unwrap().remove(&id);
        match answer {
            Ok(Ok(v)) => Ok(v),
            _ => Err(format!("The app didn't answer for the clipboard in {} s. If the system is asking the user whether Hope may use the clipboard, ask them to allow it, then try again.", wait.as_secs())),
        }
    }

    /// The app's answer to `clipboard.request`. Single use; an unknown id is refused.
    pub fn clipboard_result(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.clipboards.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such clipboard request"))?;
        let _ = tx.send(p.clone());
        Ok(json!({ "ok": true }))
    }

    /// Asks the app for the text the user has selected in the app they're in (it holds macOS's
    /// Accessibility permission; tools/selection.rs). The answer has `status` and, when read, `text`,
    /// `length` and `app`. Nothing here logs the text.
    pub async fn selection(&self) -> Result<Value, String> {
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        self.selections.lock().unwrap().insert(id.clone(), tx);
        self.out.event("selection.request", json!({ "requestId": id }));
        let answer = tokio::time::timeout(std::time::Duration::from_secs(15), rx).await;
        self.selections.lock().unwrap().remove(&id);
        match answer {
            Ok(Ok(v)) => Ok(v),
            _ => Err("Hope couldn't read the selection: the app didn't answer.".into()),
        }
    }

    /// The app's answer to `selection.request`. Single use; an unknown id is refused.
    pub fn selection_result(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.selections.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such selection request"))?;
        let _ = tx.send(p.clone());
        Ok(json!({ "ok": true }))
    }

    /// Asks the app to use the mouse or keyboard for an agent (`req` has `kind`: click, scroll,
    /// drag, type or keys; points are in the app's screen points). Waits up to `secs`.
    /// Asks the app to use the mouse or keyboard; answers its note (what a click landed on), or "".
    pub async fn input(&self, mut req: Value, secs: u64) -> Result<String, String> {
        /// However the wait ends (answered, timed out, or the turn stopped and dropped it), the chord
        /// comes back; unless answered, the app is told to stop (it checks before every key).
        struct Pending<'a> {
            app: &'a App,
            id: String,
            answered: bool,
        }
        impl Drop for Pending<'_> {
            fn drop(&mut self) {
                crate::keys::input_ended();
                self.app.inputs.lock().unwrap().remove(&self.id);
                if !self.answered {
                    self.app.out.event("input.cancel", json!({ "requestId": self.id }));
                }
            }
        }
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        self.inputs.lock().unwrap().insert(id.clone(), tx);
        req["requestId"] = json!(id);
        crate::keys::input_started();
        let mut pending = Pending { app: self, id, answered: false };
        self.out.event("input.do", req);
        let answer = tokio::time::timeout(std::time::Duration::from_secs(secs), rx).await;
        match answer {
            Ok(Ok(r)) => {
                pending.answered = true;
                r
            }
            _ => Err("Hope couldn't do it: the app didn't answer, so it was told to stop.".into()),
        }
    }

    /// The app's answer to `input.do`. Single use; an unknown id is refused.
    pub fn input_result(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.inputs.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such input request"))?;
        let r = match p.get("error").and_then(Value::as_str) {
            Some(e) => Err(e.chars().take(300).collect()),
            // What the click landed on, as the screen labels it: one line, short.
            None => Ok(p.get("note").and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control()).take(160).collect::<String>().trim().to_string()),
        };
        let _ = tx.send(r);
        Ok(json!({ "ok": true }))
    }

    /// The app's answer to `screen.capture`. Single use; an unknown id is refused.
    pub fn capture_result(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.captures.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such screen request"))?;
        let r = match p.get("error").and_then(Value::as_str) {
            Some(e) => Err(e.chars().take(300).collect()),
            None => Ok(p.clone()),
        };
        let _ = tx.send(r);
        Ok(json!({ "ok": true }))
    }

    pub fn db<T>(&self, f: impl FnOnce(&Store) -> rusqlite::Result<T>) -> anyhow::Result<T> {
        let s = self.store.lock().map_err(|_| anyhow!("store lock poisoned"))?;
        f(&s).map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => anyhow!("not found"),
            e => anyhow!(e),
        })
    }

    pub fn set_mcp_port(&self, port: u16) {
        let _ = self.mcp_port.set(port);
    }

    pub fn mcp_url(&self, thread_id: &str) -> String {
        format!("http://127.0.0.1:{}/t/{}/mcp", self.mcp_port.get().copied().unwrap_or(0), thread_id)
    }

    /// The bearer token for one chat's tool endpoint. New tokens each time the core starts.
    pub fn token(&self, thread_id: &str) -> String {
        self.tokens
            .lock()
            .unwrap()
            .entry(thread_id.to_string())
            .or_insert_with(new_token)
            .clone()
    }

    pub fn check_token(&self, thread_id: &str, header: &str) -> bool {
        match self.tokens.lock().unwrap().get(thread_id) {
            Some(t) => ct_eq(header.as_bytes(), format!("Bearer {t}").as_bytes()),
            None => false,
        }
    }

    pub fn create_thread(&self, agent: &str, title: &str, cwd: Option<&str>) -> anyhow::Result<Thread> {
        if agent.is_empty() || !agent.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            bail!("bad agent id");
        }
        let id = new_id();
        let cwd = match cwd {
            Some(raw) => {
                let p = policy::resolve(raw, &self.data_dir);
                if let Some(why) = policy::denied(&p, &self.data_dir) {
                    bail!("that folder is {why}");
                }
                if !p.is_dir() {
                    bail!("{} is not a folder", p.display());
                }
                p
            }
            None => {
                let p = self.data_dir.join("workspaces").join(&id);
                std::fs::create_dir_all(&p)?;
                p
            }
        };
        let now = now_ms();
        let t = Thread {
            id,
            title: title.to_string(),
            agent: agent.to_string(),
            cwd: cwd.to_string_lossy().into_owned(),
            created_at: now,
            updated_at: now,
            ..Default::default()
        };
        self.db(|d| d.create_thread(&t))?;
        self.thread_changed(&t.id);
        Ok(self.view(t))
    }

    pub async fn delete_thread(self: &Arc<Self>, id: &str) -> anyhow::Result<()> {
        crate::agent::close_session(self, id).await;
        self.tokens.lock().unwrap().remove(id);
        self.grants.lock().unwrap().retain(|(t, _)| t != id);
        // The accounts this chat named (asked.rs) go with it.
        crate::asked::forget(id);
        self.db(|d| d.delete_thread(id))?;
        crate::history::remove(self, id);
        self.out.event("thread.deleted", json!({ "id": id }));
        Ok(())
    }

    /// "Start fresh": the agent keeps its name, engine and what was said (shown above a line), but
    /// its next message starts a new conversation with the engine: the saved session is dropped, and
    /// what was allowed "for this chat" and the accounts it named go too.
    /// `engine`: and from now on it runs on that one (an engine can't take over another's session).
    pub async fn start_fresh(self: &Arc<Self>, id: &str, engine: Option<&str>) -> anyhow::Result<Message> {
        let t = self.db(|d| d.get_thread(id))?;
        if self.busy.lock().unwrap().contains(id) {
            bail!("this agent is still working: stop it first");
        }
        let engine = engine.filter(|e| *e != t.agent);
        if let Some(e) = engine {
            crate::team::engine(self, e).map_err(|e| anyhow!(e))?;
            self.db(|d| d.set_thread_agent(id, e))?;
        }
        crate::agent::close_session(self, id).await;
        self.db(|d| d.set_setting(&format!("session.{id}"), ""))?;
        self.tokens.lock().unwrap().remove(id);
        self.grants.lock().unwrap().retain(|(t, _)| t != id);
        crate::asked::forget(id);
        let said = match engine {
            Some(e) => format!("Started fresh on {}", crate::team::display_name(self, e)),
            None => "Started fresh".to_string(),
        };
        let m = self.add_message(id, "note", &said, json!({ "kind": "fresh" }))?;
        crate::history::save(self, id);
        self.thread_changed(id);
        Ok(m)
    }

    /// The agent ⌥⌘ talks to: the one set (`set`: an agent the user started, not one filed under
    /// another), else the one kept, else a new one on the default engine.
    pub fn main_agent(&self, set: Option<&str>) -> anyhow::Result<Thread> {
        if let Some(id) = set {
            let t = self.view(self.db(|d| d.get_thread(id))?);
            if t.parent.is_some() || t.schedule.is_some() {
                bail!("a chat Hope started on its own can't be the main agent");
            }
            let was = self.db(|d| d.get_setting(MAIN_AGENT))?;
            self.db(|d| d.set_setting(MAIN_AGENT, id))?;
            // What was allowed "for this chat" there goes: the main agent's OKs are for one step.
            self.grants.lock().unwrap().retain(|(t, _)| t != id);
            for c in was.iter().map(String::as_str).chain([id]) {
                self.thread_changed(c);
            }
            return Ok(self.view(t));
        }
        let kept = self.db(|d| d.get_setting(MAIN_AGENT))?.filter(|s| !s.is_empty());
        if let Some(t) = kept.and_then(|id| self.db(|d| d.get_thread(&id)).ok()) {
            return Ok(self.view(t));
        }
        let engine = self.db(|d| d.get_setting("pref.agent"))?.filter(|s| !s.is_empty()).unwrap_or_else(|| "claude".into());
        let t = self.create_thread(&engine, "Main", None)?;
        self.db(|d| d.set_setting(MAIN_AGENT, &t.id))?;
        self.thread_changed(&t.id);
        Ok(self.view(t))
    }

    /// The main agent, if there is one (`main_agent` makes one when there isn't).
    pub fn main_thread(&self) -> Option<Thread> {
        let id = self.db(|d| d.get_setting(MAIN_AGENT)).ok().flatten().filter(|s| !s.is_empty())?;
        self.db(|d| d.get_thread(&id)).ok()
    }

    /// An agent runs on another engine from now on (the bar's picker, for the main agent). With
    /// nothing said yet it just moves; with a conversation it starts fresh (an engine can't take over
    /// another's session; refused while it works). An engine or bot that doesn't exist is refused.
    pub async fn move_engine(self: &Arc<Self>, id: &str, engine: &str) -> anyhow::Result<()> {
        let t = self.db(|d| d.get_thread(id))?;
        if t.agent == engine {
            return Ok(());
        }
        if self.db(|d| d.messages(id))?.is_empty() {
            crate::team::engine(self, engine).map_err(|e| anyhow!(e))?;
            self.db(|d| d.set_thread_agent(id, engine))?;
            self.thread_changed(id);
            return Ok(());
        }
        self.start_fresh(id, Some(engine)).await.map(|_| ())
    }

    /// `move_engine` once the agent is done working: one running as a deleted bot couldn't take the
    /// next question. Nothing to do if it's moved meanwhile (another pick) or been deleted.
    pub fn move_engine_when_free(self: &Arc<Self>, id: &str, from: &str, engine: &str) {
        let (app, id, from, engine) = (self.clone(), id.to_string(), from.to_string(), engine.to_string());
        tokio::spawn(async move {
            loop {
                match app.db(|d| d.get_thread(&id)) {
                    Ok(t) if t.agent == from => {}
                    _ => return,
                }
                if !app.busy.lock().unwrap().contains(&id) {
                    if let Err(e) = app.move_engine(&id, &engine).await {
                        eprintln!("hope-core: the main agent stays on the deleted bot: {e}");
                    }
                    return;
                }
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            }
        });
    }

    /// The engine for new agents changed (the menu bar, the bar): a main agent with nothing said yet
    /// goes with it, having nothing to lose; one with a conversation keeps its engine and what it
    /// remembers (the bar's picker moves it, with `move_engine`). Never refuses the pick.
    pub async fn main_follows_new(self: &Arc<Self>, engine: &str) {
        let Some(t) = self.main_thread() else { return };
        if t.agent == engine || !self.db(|d| d.messages(&t.id)).is_ok_and(|m| m.is_empty()) {
            return;
        }
        if let Err(e) = self.move_engine(&t.id, engine).await {
            eprintln!("hope-core: the main agent stays on its engine: {e}");
        }
    }

    /// Says a chat changed, as the user sees it (its state included), and so does the agent it's
    /// filed under, whose `overall` state may have changed with it.
    pub fn thread_changed(&self, id: &str) {
        let Ok(all) = self.views() else { return };
        let Some(t) = all.iter().find(|t| t.id == id) else { return };
        self.out.event("thread.updated", json!({ "thread": t }));
        if let Some(up) = t.parent.as_deref().and_then(|p| all.iter().find(|t| t.id == p)) {
            self.out.event("thread.updated", json!({ "thread": up }));
        }
    }

    /// One chat as the user sees it (`views` has the reasoning).
    pub fn view(&self, t: Thread) -> Thread {
        let id = t.id.clone();
        self.views().ok().and_then(|all| all.into_iter().find(|v| v.id == id)).unwrap_or(t)
    }

    /// Every chat, newest first, as the user sees it: each with its own state, what it's filed under
    /// (a bot's handoff: the chat it all started in; a scheduled run: its schedule) and, for the
    /// rest, the most pressing state among it and the chats filed under it.
    pub fn views(&self) -> anyhow::Result<Vec<Thread>> {
        let (mut all, from, runs, main) =
            self.db(|d| Ok((d.list_threads()?, d.settings_with_prefix("team.from.")?, d.scheduled_chats()?, d.get_setting(MAIN_AGENT)?)))?;
        let busy = self.busy.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let asking: HashSet<String> = self.pending.lock().unwrap_or_else(|e| e.into_inner()).values().map(|p| p.thread_id.clone()).collect();
        let ids: HashSet<String> = all.iter().map(|t| t.id.clone()).collect();
        for t in all.iter_mut() {
            t.state = own_state(t, busy.contains(&t.id), asking.contains(&t.id)).to_string();
            // Up the handoffs to the chat it all started in (at most a few; a loop can't trap it).
            let mut root = t.id.clone();
            for _ in 0..8 {
                match from.get(&root).filter(|up| !up.is_empty() && ids.contains(*up)) {
                    Some(up) => root = up.clone(),
                    None => break,
                }
            }
            t.parent = (root != t.id).then_some(root);
            t.schedule = if t.parent.is_none() { runs.get(&t.id).copied() } else { None };
            t.main = main.as_deref() == Some(t.id.as_str());
        }
        let mut overall: HashMap<String, &'static str> = HashMap::new();
        for t in &all {
            let at = t.parent.clone().unwrap_or_else(|| t.id.clone());
            let e = overall.entry(at).or_insert("idle");
            *e = more_pressing(e, &t.state);
        }
        for t in all.iter_mut() {
            t.overall = match t.parent {
                Some(_) => t.state.clone(),
                None => overall.get(&t.id).copied().unwrap_or("idle").to_string(),
            };
        }
        Ok(all)
    }

    pub fn add_message(&self, thread_id: &str, role: &str, text: &str, meta: Value) -> anyhow::Result<Message> {
        let m = Message {
            id: new_id(),
            thread_id: thread_id.to_string(),
            role: role.to_string(),
            text: text.to_string(),
            meta,
            created_at: now_ms(),
        };
        self.db(|d| d.add_message(&m))?;
        self.last_msg.lock().unwrap().insert(thread_id.to_string(), m.id.clone());
        self.out.event("message.created", json!({ "message": m }));
        Ok(m)
    }

    /// The newest message in a chat this session (used to start a new bubble after a card).
    pub fn last_message(&self, thread_id: &str) -> Option<String> {
        self.last_msg.lock().unwrap().get(thread_id).cloned()
    }

    pub fn update_message(&self, id: &str, text: &str, meta: Value) {
        if self.db(|d| d.set_message(id, text, &meta)).is_ok() {
            if let Ok(m) = self.db(|d| d.get_message(id)) {
                self.out.event("message.updated", json!({ "message": m }));
            }
        }
    }

    pub fn mode(&self, a: Action) -> Mode {
        self.db(|d| d.get_setting(&format!("mode.{}", a.key())))
            .ok()
            .flatten()
            .and_then(|v| Mode::from_key(&v))
            .filter(|m| !(a.once_only() && *m == Mode::Always))
            .unwrap_or_else(|| a.default_mode())
    }

    pub fn set_mode(&self, action: &str, mode: &str) -> anyhow::Result<()> {
        let a = Action::from_key(action).ok_or_else(|| anyhow!("unknown action \"{action}\""))?;
        let m = Mode::from_key(mode).ok_or_else(|| anyhow!("unknown mode \"{mode}\""))?;
        if m == Mode::Auto && a != Action::RunCommand {
            bail!("Auto is only for commands");
        }
        if m == Mode::Always && a.once_only() {
            bail!("\"{}\" asks every time", a.label());
        }
        self.db(|d| d.set_setting(&format!("mode.{}", a.key()), m.key()))?;
        self.db(|d| d.ledger_add(None, "settings", a.key(), m.key(), "changed in Settings"))?;
        Ok(())
    }

    pub fn settings_json(&self) -> Value {
        let modes: Vec<Value> = Action::ALL
            .iter()
            .map(|a| {
                let choices: &[&str] = if *a == Action::RunCommand {
                    &["auto", "ask", "always", "never"]
                } else if a.once_only() {
                    &["ask", "never"]
                } else {
                    &["ask", "always", "never"]
                };
                json!({ "action": a.key(), "label": a.label(), "mode": self.mode(*a).key(), "choices": choices, "mac": a.mac_only(), "beta": a.beta() })
            })
            .collect();
        let mut prefs = serde_json::Map::new();
        for k in PREFS {
            let v = self.db(|d| d.get_setting(&format!("pref.{k}"))).ok().flatten();
            prefs.insert(k.to_string(), v.map(Value::String).unwrap_or(Value::Null));
        }
        json!({ "modes": modes, "prefs": prefs })
    }

    /// Whether voice goes through Sarvam: a key was handed over and Settings doesn't say "local".
    pub fn sarvam_on(&self) -> bool {
        self.sarvam.usable() && !self.voice_local()
    }

    /// Sarvam will listen: its key is in, or the app is still unlocking it (sarvam.rs), and the user
    /// didn't pick this computer's voice.
    pub fn sarvam_may_listen(&self) -> bool {
        (self.sarvam.usable() || (!self.sarvam.via_hope() && self.sarvam.keys_pending())) && !self.voice_local()
    }

    /// Deepgram's American voice reads English answers (deepgram.rs).
    pub fn deepgram_on(&self) -> bool {
        self.deepgram.usable() && !self.voice_local()
    }

    /// Settings › Voice on "This computer": nothing goes to Sarvam or Deepgram.
    fn voice_local(&self) -> bool {
        self.db(|d| d.get_setting("pref.voice.engine")).ok().flatten().as_deref() == Some("local")
    }

    /// The mascots kept so far (ui/src/mascot/saved.ts), by id: what the windows draw from.
    pub fn looks(&self) -> anyhow::Result<Value> {
        let rows = self.db(|d| d.looks())?;
        let mut all = serde_json::Map::new();
        for (id, look) in rows {
            if let Ok(v) = serde_json::from_str::<Value>(&look) {
                all.insert(id, v);
            }
        }
        Ok(Value::Object(all))
    }

    /// Keeps a chat's or bot's mascot the first time a window draws it; a later one for the same id
    /// changes nothing, so the face people know stays. The windows check a look before drawing it;
    /// here, only that it's a small object, for a chat, a bot or an engine a chat runs on. Returns the one kept.
    pub fn keep_look(&self, id: &str, look: Option<&Value>) -> anyhow::Result<Value> {
        let look = look.filter(|v| v.is_object()).ok_or_else(|| anyhow!("a look is an object"))?;
        let text = look.to_string();
        if text.len() > LOOK_MAX {
            bail!("look too big");
        }
        if !self.db(|d| d.has_mascot(id))? {
            bail!("no chat, bot or engine \"{id}\"");
        }
        let kept = self.db(|d| d.keep_look(id, &text))?;
        Ok(serde_json::from_str(&kept)?)
    }

    pub fn set_pref(&self, key: &str, value: &str) -> anyhow::Result<()> {
        if !PREFS.contains(&key) {
            bail!("unknown preference \"{key}\"");
        }
        if value.len() > 200 {
            bail!("value too long");
        }
        if key == "keys.chord" && !crate::keys::CHORDS.iter().any(|(n, _, _)| *n == value) {
            bail!("unknown keys \"{value}\"");
        }
        if key == crate::dictation::PREF {
            crate::dictation::check(value)?;
        }
        if key == crate::dictation::KEY_PREF {
            crate::dictation::check_key(value)?;
        }
        if key == "agent.anthropicModel" || key == "agent.openaiModel" {
            crate::api_agent::check_model(value)?;
        }
        if key == "crew" && !matches!(value, "right" | "left" | "off") {
            bail!("crew is \"right\", \"left\" or \"off\"");
        }
        if key == "updates.check" && !matches!(value, "on" | "off") {
            bail!("updates.check is \"on\" or \"off\"");
        }
        if key == "updates.latest" && !(value.is_empty() || is_version(value)) {
            bail!("updates.latest is a version like 0.2.0, or empty");
        }
        self.db(|d| d.set_setting(&format!("pref.{key}"), value))?;
        if key == "keys.chord" {
            let label = crate::keys::choose(Some(value));
            self.out.event("chord.keys", json!({ "name": value, "keys": label }));
        }
        if key == crate::dictation::PREF {
            crate::dictation::set(self, value);
        }
        if key == crate::dictation::KEY_PREF {
            crate::dictation::set_key(self, value);
        }
        Ok(())
    }

    /// Whether `action` was allowed "for this chat" in this chat.
    pub fn granted(&self, thread_id: &str, action: Action) -> bool {
        self.grants.lock().unwrap().contains(&(thread_id.to_string(), action))
    }

    pub fn ledger(&self, thread_id: &str, action: Action, target: &str, decision: &str, detail: &str) {
        let _ = self.db(|d| d.ledger_add(Some(thread_id), action.key(), target, decision, detail));
    }

    /// Every agent action goes through here. `Err` carries the sentence the agent sees.
    pub async fn gate(&self, thread_id: &str, action: Action, target: &str, detail: &str) -> Result<(), String> {
        self.gate_with(thread_id, action, target, detail, None).await
    }

    /// `gate`, where a card shows `shown` but the activity log keeps only `detail` (text to copy
    /// can be a password: the log keeps its length).
    pub async fn gate_shown(&self, thread_id: &str, action: Action, target: &str, detail: &str, shown: &str) -> Result<(), String> {
        self.gate_inner(thread_id, action, target, detail, None, Some(shown)).await
    }

    /// `look`: for a command, whether it's free of anything risky (decides Auto).
    pub async fn gate_with(
        &self,
        thread_id: &str,
        action: Action,
        target: &str,
        detail: &str,
        look: Option<Result<(), crate::lookonly::Asked>>,
    ) -> Result<(), String> {
        self.gate_inner(thread_id, action, target, detail, look, None).await
    }

    async fn gate_inner(
        &self,
        thread_id: &str,
        action: Action,
        target: &str,
        detail: &str,
        look: Option<Result<(), crate::lookonly::Asked>>,
        shown: Option<&str>,
    ) -> Result<(), String> {
        let shown = shown.unwrap_or(detail);
        let mut why: Option<String> = None;
        // A turn from the user's paired phone (telegram.rs), or a teammate's working for one (team.rs),
        // is a remote way in. Reading files, looking inside folders, searching past chats and finding
        // the computer need "Read my files from my phone"; looking at the screen, clicking, typing,
        // running commands, changing files and sending or changing anything in an account need "Let my
        // phone run actions" (telegram::switch_for). With the switch off it's refused; on, each one
        // asks, every time ("for this chat" from an earlier card doesn't count), whatever Permissions
        // says ("Never" still means never).
        let phone_switch = crate::telegram::switch_for(action)
            .filter(|_| crate::team::works_for(self, thread_id) == crate::asked::Origin::Phone);
        let from_phone = phone_switch.is_some();
        if let Some(key) = phone_switch {
            if self.mode(action) != Mode::Never && !crate::telegram::switch_on(self, key) {
                self.ledger(thread_id, action, target, "blocked (from your phone)", detail);
                return Err(crate::telegram::refused(key).into());
            }
        }
        let mode = match self.mode(action) {
            Mode::Always | Mode::Auto | Mode::Ask if from_phone => {
                why = Some("it came from your phone".into());
                Mode::Ask
            }
            // A chat a schedule started runs while you may be away: it always asks before commands,
            // file changes and looks at the screen, whatever Permissions says ("Never" still means never).
            Mode::Always | Mode::Auto
                if matches!(action, Action::RunCommand | Action::WriteFile | Action::LookScreen | Action::Click | Action::Type)
                    && self.db(|d| d.is_scheduled(thread_id)).unwrap_or(true) =>
            {
                Mode::Ask
            }
            Mode::Auto => match look {
                Some(Ok(())) => {
                    eprintln!("hope-core: auto: ran a command with nothing risky in it");
                    self.ledger(thread_id, action, target, "allowed (auto: nothing risky)", detail);
                    return Ok(());
                }
                Some(Err(a)) => {
                    eprintln!("hope-core: auto: asked ({})", a.category);
                    why = Some(a.reason);
                    Mode::Ask
                }
                None => Mode::Ask,
            },
            m => m,
        };
        let detail_logged = match &why {
            Some(w) => format!("{detail}; asked because {w}"),
            None => detail.to_string(),
        };
        let detail = detail_logged.as_str();
        let decision = match mode {
            Mode::Never => {
                self.ledger(thread_id, action, target, "blocked by settings", detail);
                return Err(format!("\"{}\" is turned off in Hope's settings, so this was not done.", action.label()));
            }
            Mode::Always => "allowed (always)",
            // (Auto has been decided above: it never gets here as Auto.)
            Mode::Ask | Mode::Auto => {
                let once = from_phone || self.once_only(thread_id, action);
                if !once && self.grants.lock().unwrap().contains(&(thread_id.to_string(), action)) {
                    "allowed (this chat)"
                } else {
                    match self.ask(thread_id, action, target, shown, why.as_deref()).await {
                        Some(Decision::Once) => "approved once",
                        Some(Decision::Chat) if once => "approved once",
                        Some(Decision::Chat) => {
                            self.grants.lock().unwrap().insert((thread_id.to_string(), action));
                            "approved for this chat"
                        }
                        Some(Decision::Deny) => {
                            self.ledger(thread_id, action, target, "declined", detail);
                            return Err("The user declined this action. Don't retry it; say what you'd need instead.".into());
                        }
                        None => {
                            self.ledger(thread_id, action, target, "no answer", detail);
                            return Err("The user didn't answer, so this was not done.".into());
                        }
                    }
                }
            }
        };
        self.ledger(thread_id, action, target, decision, detail);
        Ok(())
    }

    /// Whether an OK for `action` in this chat is for this one step only: always for some actions,
    /// and for everything the main agent does. ⌥⌘ talks to it all day, so "for this chat" there
    /// would last days (2026-12-08: no standing permissions from the bar).
    fn once_only(&self, thread_id: &str, action: Action) -> bool {
        action.once_only() || self.db(|d| d.get_setting(MAIN_AGENT)).ok().flatten().as_deref() == Some(thread_id)
    }

    /// `shown`: what the card shows (the detail without the gate's reason); `why` (Auto, the phone)
    /// says why this one asks.
    async fn ask(&self, thread_id: &str, action: Action, target: &str, shown: &str, why: Option<&str>) -> Option<Decision> {
        let id = new_id();
        let (tx, rx) = oneshot::channel();
        let meta = json!({
            "approvalId": id, "action": action.key(), "label": action.label(),
            "target": target, "detail": shown, "why": why, "status": "pending", "onceOnly": self.once_only(thread_id, action),
        });
        let msg = self.add_message(thread_id, "approval", action.label(), meta.clone()).ok()?;
        self.pending.lock().unwrap().insert(id.clone(), Pending { tx, thread_id: thread_id.to_string(), shown: std::time::Instant::now() });
        self.out.event(
            "approval.request",
            json!({ "approvalId": id, "threadId": thread_id, "label": action.label(), "target": target }),
        );
        self.thread_changed(thread_id); // it needs the user now
        let answer = tokio::time::timeout(APPROVAL_WAIT, rx).await.ok().and_then(Result::ok);
        self.pending.lock().unwrap().remove(&id);
        self.thread_changed(thread_id);
        let status = match answer {
            Some(Decision::Once) => "approved-once",
            Some(Decision::Chat) => "approved-chat",
            Some(Decision::Deny) => "denied",
            None => "expired",
        };
        let mut meta = meta;
        meta["status"] = json!(status);
        self.update_message(&msg.id, &msg.text, meta);
        answer
    }

    /// The renderer's answer to an approval card. Single use: a second answer is refused.
    pub fn respond(&self, id: &str, decision: &str) -> anyhow::Result<Value> {
        let d = match decision {
            "once" => Decision::Once,
            "chat" => Decision::Chat,
            "deny" => Decision::Deny,
            _ => bail!("decision must be once, chat or deny"),
        };
        let p = {
            let mut pending = self.pending.lock().unwrap();
            let early = pending.get(id).is_some_and(|p| d != Decision::Deny && p.shown.elapsed() < min_read_time());
            if early {
                bail!("too soon: read the card first");
            }
            pending.remove(id).ok_or_else(|| anyhow!("that approval was already answered or has expired"))?
        };
        let thread_id = p.thread_id.clone();
        p.tx.send(d).map_err(|_| anyhow!("the action is no longer waiting"))?;
        Ok(json!({ "ok": true, "threadId": thread_id }))
    }

    /// Fires when the user presses Stop in a chat; running commands listen for it.
    pub fn stop_signal(&self, thread_id: &str) -> Arc<tokio::sync::Notify> {
        self.stops.lock().unwrap().entry(thread_id.to_string()).or_default().clone()
    }

    /// Cancelling a chat's turn drops its pending approvals as declined.
    pub fn deny_pending(&self, thread_id: &str) {
        let ids: Vec<String> = self
            .pending
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, p)| p.thread_id == thread_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let _ = self.respond(&id, "deny");
        }
    }
}

/// The setting naming the main agent (not a pref: set through `threads.main`, which checks it).
const MAIN_AGENT: &str = "main.agent";

/// A chat's own state: asking for an OK, working, or how its last turn ended if the user hasn't
/// looked since ("done", "failed"); else idle. Stopped by the user is idle.
pub fn own_state(t: &Thread, busy: bool, asking: bool) -> &'static str {
    let unseen = t.finished_at > t.seen_at;
    match () {
        _ if asking => "needs-you",
        _ if busy => "working",
        _ if unseen && t.last == "failed" => "failed",
        _ if unseen && t.last == "done" => "done",
        _ => "idle",
    }
}

/// The state to show of two: asking first, then a failure, working, done, idle.
pub fn more_pressing(a: &'static str, b: &str) -> &'static str {
    const ORDER: [&str; 5] = ["needs-you", "failed", "working", "done", "idle"];
    let rank = |s: &str| ORDER.iter().position(|o| *o == s).unwrap_or(ORDER.len());
    if rank(b) < rank(a) {
        ORDER[rank(b)]
    } else {
        a
    }
}

#[cfg(test)]
mod tests {
    use super::is_version;

    #[test]
    fn update_versions_are_three_numbers() {
        for ok in ["0.2.0", "1.10.300", "0.0.1"] {
            assert!(is_version(ok), "{ok}");
        }
        for bad in ["", "v0.2.0", "0.2", "0.2.0.1", "0.2.0-beta", "0..1", "a.b.c", "12345.0.0", " 0.2.0"] {
            assert!(!is_version(bad), "{bad}");
        }
    }
}
