//! Hope's server gate: in a build that has Hope's server (main starts the core with HOPE_GATE=1),
//! nothing runs until the user's Hope account allows it. Signed out, or signed in with no plan:
//! nothing. The own-agent plan: their own agents (Claude Code, Codex, their own API keys), no Hope's
//! AI and no voice at all. Hope's AI with credits: everything. Hope's server out of reach: nothing,
//! until it's back.
//!
//! The core never talks to the server for this: it asks the app (`hope.access`, answered with
//! `hope.accessResult`), which holds the sign-in. A start by the user at this computer (a message,
//! the voice bar, dictation) asks with `use`, which may top up expired credits from the card first;
//! schedules and bots only look, and never cause a charge. The app also tells the core what it
//! last heard (a `hope.accessResult` with no `requestId`), at startup and when it changes.
//!
//! Without the server the gate is open and nothing here runs.
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Mutex,
    },
    time::{Duration, Instant},
};

use anyhow::anyhow;
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::protocol::Out;

/// How long a start waits for the app: more than its worst case (a sign-in token, the server's
/// answer, then waiting out a top-up from the card).
const ASK_WAIT: Duration = Duration::from_secs(75);
/// Set once Hope's AI has been made the engine for new chats (`select_at_first`).
const SELECTED_ONCE: &str = "hope.selectedHopeAi";

/// How long the app's last answer stands for schedules, bots and reading aloud. Older, they ask again.
const FRESH: Duration = Duration::from_secs(90);
/// How long it stands for the microphone to open at once: longer than the app's own look (every 5
/// minutes), so a hold to talk doesn't wait for the server; the recording becomes text only if the
/// answer the start asks for meanwhile allows it.
const FRESH_FOR_RECORDING: Duration = Duration::from_secs(360);
/// How long it stands for turning a recording into text, which follows a start that just asked.
const FRESH_FOR_LISTENING: Duration = Duration::from_secs(600);

/// What a start needs from the account.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Need {
    /// The user's own agent: Claude Code, Codex, their own API key.
    OwnAgent,
    /// Hope's AI (the `hope-ai` engine), paid from credits.
    HopeAi,
    /// Listening or reading aloud, Hope's voices and this computer's alike.
    Voice,
}

impl Need {
    /// What a turn on `engine` needs.
    pub fn for_engine(engine: &str) -> Need {
        if engine == crate::api_agent::HOPE_ENGINE {
            Need::HopeAi
        } else {
            Need::OwnAgent
        }
    }
}

/// Who started it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum How {
    /// The user, at this computer: asks with `use` (may top up expired credits first).
    Use,
    /// A schedule or a bot: looks only.
    Look,
}

/// Why a start was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    SignedOut,
    /// Signed in, and nothing the start needs is paid for (or the credits ran out).
    NoPlan,
    /// The own-agent plan, and this chat runs on Hope's AI.
    NeedsHopeAi,
    /// The own-agent plan, and voice comes with Hope's AI only.
    NoVoice,
    /// Credits ran out and the card was refused for more.
    CardFailed,
    /// Hope's server (or its sign-in) is out of reach.
    Unreachable,
}

impl Refusal {
    pub fn kind(self) -> &'static str {
        match self {
            Refusal::SignedOut => "signed-out",
            Refusal::NoPlan => "no-plan",
            Refusal::NeedsHopeAi => "needs-hope-ai",
            Refusal::NoVoice => "no-voice",
            Refusal::CardFailed => "card-failed",
            Refusal::Unreachable => "unreachable",
        }
    }

    pub fn sentence(self) -> &'static str {
        match self {
            Refusal::SignedOut => "Sign in to Hope in Settings › Account to use it.",
            Refusal::NoPlan => "Hope needs a plan or credits to do this. See Settings › Account.",
            Refusal::NeedsHopeAi => "This chat runs on Hope's AI, which needs credits. Add them in Settings › Account, or pick your own agent for this chat.",
            Refusal::NoVoice => "Talking to Hope comes with Hope's AI. Start it in Settings › Account.",
            Refusal::CardFailed => "Hope couldn't add credits: your card was refused. Update it in Settings › Account.",
            Refusal::Unreachable => "Hope can't reach its server, so it can't check your account. It works again once it reconnects.",
        }
    }
}

/// What the app last said about the account.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Known {
    Access { own_agent: bool, hope_ai: bool, voice: bool, card_failed: bool },
    Refused(Refusal),
}

impl Known {
    fn from(p: &Value) -> Known {
        if let Some(a) = p.get("access").filter(|a| a.is_object()) {
            let flag = |k: &str| a.get(k).and_then(Value::as_bool).unwrap_or(false);
            return Known::Access {
                own_agent: flag("ownAgent"),
                hope_ai: flag("hopeAI"),
                voice: flag("voice"),
                card_failed: a.get("topUp").and_then(Value::as_str) == Some("card_failed"),
            };
        }
        // Anything but a plain "signed-out" is treated as out of reach: the gate stays shut either way.
        Known::Refused(if p.get("reason").and_then(Value::as_str) == Some("signed-out") { Refusal::SignedOut } else { Refusal::Unreachable })
    }

    fn allows(&self, need: Need) -> Result<(), Refusal> {
        let Known::Access { own_agent, hope_ai, voice, card_failed } = *self else {
            let Known::Refused(r) = self else { unreachable!() };
            return Err(*r);
        };
        let ok = match need {
            Need::OwnAgent => own_agent,
            Need::HopeAi => hope_ai,
            Need::Voice => voice,
        };
        if ok {
            Ok(())
        } else if card_failed {
            Err(Refusal::CardFailed)
        } else if own_agent && need == Need::HopeAi {
            Err(Refusal::NeedsHopeAi)
        } else if own_agent && need == Need::Voice {
            Err(Refusal::NoVoice)
        } else {
            Err(Refusal::NoPlan)
        }
    }
}

pub struct HopeGate {
    on: AtomicBool,
    out: Out,
    last: Mutex<Option<(Instant, Known)>>,
    waiting: Mutex<HashMap<String, oneshot::Sender<Known>>>,
    /// ASK_WAIT (a test of the app not answering sets less).
    ask_wait: Duration,
    /// Called when what the app says changes (voice's held refusal is lifted then).
    on_change: Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
}

impl HopeGate {
    /// On when main started the core with HOPE_GATE=1: shut until the app answers.
    pub fn new(out: Out) -> Self {
        HopeGate {
            on: AtomicBool::new(std::env::var("HOPE_GATE").as_deref() == Ok("1")),
            out,
            last: Mutex::new(None),
            waiting: Mutex::new(HashMap::new()),
            ask_wait: ASK_WAIT,
            on_change: Mutex::new(None),
        }
    }

    pub fn on(&self) -> bool {
        self.on.load(SeqCst)
    }

    #[cfg(test)]
    pub fn switch_on(&self) {
        self.on.store(true, SeqCst);
    }

    pub fn when_changed(&self, f: impl Fn() + Send + Sync + 'static) {
        *self.on_change.lock().unwrap() = Some(Box::new(f));
    }

    /// May a start that needs `need` go ahead? Asks the app (the user's starts always; others when
    /// its last answer is old). No answer in time: refused.
    pub async fn check(&self, need: Need, how: How) -> Result<(), Refusal> {
        if !self.on() {
            return Ok(());
        }
        if how == How::Look
            && let Some(known) = self.fresh(FRESH)
        {
            return known.allows(need);
        }
        self.ask(how == How::Use).await.allows(need)
    }

    /// The voice bar, the hold keys and dictation: they record at once when the last answer allows
    /// voice, and ask with `use` meanwhile (a recording is only turned into text, by Hope's voice or
    /// this computer's, if that answer allows it too). Otherwise they wait for the answer.
    pub async fn check_recording(self: &std::sync::Arc<Self>, need: Need) -> Result<(), Refusal> {
        if !self.on() {
            return Ok(());
        }
        if self.fresh(FRESH_FOR_RECORDING).is_some_and(|k| k.allows(need).is_ok()) {
            let me = self.clone();
            tokio::spawn(async move {
                me.ask(true).await;
            });
            return Ok(());
        }
        self.ask(true).await.allows(need)
    }

    /// For code that can't wait (a recording becoming text): the app's last answer, if recent.
    pub fn allows_now(&self, need: Need) -> Result<(), Refusal> {
        if !self.on() {
            return Ok(());
        }
        self.fresh(FRESH_FOR_LISTENING).map_or(Err(Refusal::Unreachable), |k| k.allows(need))
    }

    /// Tells the app's windows a start was refused, so they can say why and offer the account page.
    pub fn tell(&self, r: Refusal, origin: &str, thread: Option<&str>) {
        self.out.event("hope.refused", json!({ "kind": r.kind(), "message": r.sentence(), "origin": origin, "threadId": thread }));
    }

    fn fresh(&self, max: Duration) -> Option<Known> {
        self.last.lock().unwrap().as_ref().filter(|(at, _)| at.elapsed() <= max).map(|(_, k)| k.clone())
    }

    fn remember(&self, known: Known) {
        let changed = {
            let mut last = self.last.lock().unwrap();
            let changed = last.as_ref().is_none_or(|(_, k)| *k != known);
            *last = Some((Instant::now(), known));
            changed
        };
        if changed {
            if let Some(f) = self.on_change.lock().unwrap().as_ref() {
                f();
            }
        }
    }

    async fn ask(&self, use_it: bool) -> Known {
        let id = crate::app::new_id();
        let (tx, rx) = oneshot::channel();
        self.waiting.lock().unwrap().insert(id.clone(), tx);
        self.out.event("hope.access", json!({ "requestId": id, "use": use_it }));
        let answer = tokio::time::timeout(self.ask_wait, rx).await;
        self.waiting.lock().unwrap().remove(&id);
        // No answer is not remembered: the next start asks again.
        answer.ok().and_then(Result::ok).unwrap_or(Known::Refused(Refusal::Unreachable))
    }

    /// `hope.accessResult` from the app: {"requestId"?, "access": {ownAgent, hopeAI, voice, topUp}}
    /// or {"requestId"?, "reason": "signed-out" | "unreachable"}. Without a requestId it's news (at
    /// startup, a sign-in, a plan started, the server lost or back).
    pub fn answer(&self, p: &Value) -> anyhow::Result<Value> {
        let known = Known::from(p);
        self.remember(known.clone());
        if let Some(id) = p.get("requestId").and_then(Value::as_str) {
            let tx = self.waiting.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such access request"))?;
            let _ = tx.send(known);
        }
        Ok(json!({ "ok": true }))
    }

    #[cfg(test)]
    pub fn for_test(out: Out, ask_wait: Duration) -> std::sync::Arc<Self> {
        let g = HopeGate { ask_wait, ..HopeGate::new(out) };
        g.switch_on();
        std::sync::Arc::new(g)
    }
}

/// The account says Hope's AI was started (`selected: "hope_ai"`): the first time, new chats and a
/// main agent with nothing said yet run on it. Once only: a later pick of the user's own stays.
pub async fn select_at_first(app: &std::sync::Arc<crate::app::App>, p: &Value) {
    if p.pointer("/access/selected").and_then(Value::as_str) != Some("hope_ai") {
        return;
    }
    if app.db(|d| d.get_setting(SELECTED_ONCE)).ok().flatten().is_some() || app.db(|d| d.set_setting(SELECTED_ONCE, "1")).is_err() {
        return;
    }
    let engine = crate::api_agent::HOPE_ENGINE;
    if app.set_pref("agent", engine).is_ok() {
        app.main_follows_new(engine).await;
        app.out.event("prefs.updated", json!({ "prefs": app.settings_json()["prefs"] }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn access(own: bool, hope: bool, voice: bool, top_up: &str) -> Value {
        json!({ "access": { "ownAgent": own, "hopeAI": hope, "voice": voice, "selected": null, "topUp": top_up } })
    }

    /// Answers each `hope.access` the core asks with `reply`, counting asks with and without `use`.
    fn app_answers(g: std::sync::Arc<HopeGate>, mut rx: tokio::sync::mpsc::UnboundedReceiver<String>, reply: Value) -> std::sync::Arc<Mutex<(u32, u32)>> {
        let asked = std::sync::Arc::new(Mutex::new((0, 0)));
        let counts = asked.clone();
        tokio::spawn(async move {
            while let Some(line) = rx.recv().await {
                let m: Value = serde_json::from_str(&line).unwrap();
                if m["event"] == "hope.access" {
                    let mut c = counts.lock().unwrap();
                    if m["use"] == true { c.0 += 1 } else { c.1 += 1 }
                    let mut r = reply.clone();
                    r["requestId"] = m["requestId"].clone();
                    g.answer(&r).unwrap();
                }
            }
        });
        asked
    }

    #[test]
    fn what_each_plan_allows() {
        let none = Known::from(&access(false, false, false, "none"));
        let own = Known::from(&access(true, false, false, "none"));
        let hope = Known::from(&access(true, true, true, "none"));
        let card = Known::from(&access(false, false, false, "card_failed"));
        for need in [Need::OwnAgent, Need::HopeAi, Need::Voice] {
            assert_eq!(none.allows(need), Err(Refusal::NoPlan));
            assert_eq!(hope.allows(need), Ok(()));
            assert_eq!(card.allows(need), Err(Refusal::CardFailed));
        }
        assert_eq!(own.allows(Need::OwnAgent), Ok(()));
        assert_eq!(own.allows(Need::HopeAi), Err(Refusal::NeedsHopeAi));
        assert_eq!(own.allows(Need::Voice), Err(Refusal::NoVoice));
        assert_eq!(Known::from(&json!({ "reason": "signed-out" })).allows(Need::OwnAgent), Err(Refusal::SignedOut));
        assert_eq!(Known::from(&json!({ "reason": "unreachable" })).allows(Need::OwnAgent), Err(Refusal::Unreachable));
        assert_eq!(Known::from(&json!({ "reason": "something new" })).allows(Need::OwnAgent), Err(Refusal::Unreachable));
        assert_eq!(Known::from(&json!({})).allows(Need::OwnAgent), Err(Refusal::Unreachable));
        assert_eq!(Need::for_engine("hope-ai"), Need::HopeAi);
        assert_eq!(Need::for_engine("claude"), Need::OwnAgent);
    }

    #[tokio::test]
    async fn off_without_the_server() {
        let (out, _rx) = Out::capture();
        let g = HopeGate::new(out);
        assert!(!g.on());
        assert_eq!(g.check(Need::HopeAi, How::Use).await, Ok(()));
        assert_eq!(g.allows_now(Need::Voice), Ok(()));
    }

    #[tokio::test]
    async fn shut_until_the_app_answers() {
        let (out, _rx) = Out::capture();
        let g = HopeGate::for_test(out, Duration::from_millis(200));
        // Nothing heard yet: a schedule asks, nobody answers, refused.
        assert_eq!(g.check(Need::OwnAgent, How::Look).await, Err(Refusal::Unreachable));
        assert_eq!(g.allows_now(Need::Voice), Err(Refusal::Unreachable));
        // The app's news at startup opens it for what the plan allows.
        g.answer(&access(true, false, false, "none")).unwrap();
        assert_eq!(g.check(Need::OwnAgent, How::Look).await, Ok(()));
        assert_eq!(g.check(Need::HopeAi, How::Look).await, Err(Refusal::NeedsHopeAi));
        assert_eq!(g.allows_now(Need::Voice), Err(Refusal::NoVoice));
        // Losing the server shuts it again.
        g.answer(&json!({ "reason": "unreachable" })).unwrap();
        assert_eq!(g.check(Need::OwnAgent, How::Look).await, Err(Refusal::Unreachable));
    }

    #[tokio::test]
    async fn only_the_users_starts_ask_with_use() {
        let (out, rx) = Out::capture();
        let g = HopeGate::for_test(out, Duration::from_secs(5));
        let asked = app_answers(g.clone(), rx, access(true, true, true, "none"));
        // The user's starts each ask, with use.
        assert_eq!(g.check(Need::HopeAi, How::Use).await, Ok(()));
        assert_eq!(g.check(Need::OwnAgent, How::Use).await, Ok(()));
        assert_eq!(*asked.lock().unwrap(), (2, 0));
        // Schedules and bots look at the fresh answer, and never use.
        assert_eq!(g.check(Need::HopeAi, How::Look).await, Ok(()));
        assert_eq!(*asked.lock().unwrap(), (2, 0));
        // Once it's old, they ask again, still without use.
        *g.last.lock().unwrap() = None;
        assert_eq!(g.check(Need::OwnAgent, How::Look).await, Ok(()));
        assert_eq!(*asked.lock().unwrap(), (2, 1));
    }

    #[tokio::test]
    async fn recording_starts_at_once_when_voice_is_allowed_and_asks_meanwhile() {
        let (out, rx) = Out::capture();
        let g = HopeGate::for_test(out, Duration::from_secs(5));
        // The server now says no voice (the credits ran out), but the last word allowed it.
        let asked = app_answers(g.clone(), rx, access(true, false, false, "none"));
        g.answer(&access(true, true, true, "none")).unwrap();
        // Four minutes old (the app looks every five): still at once.
        *g.last.lock().unwrap() = Some((Instant::now() - Duration::from_secs(240), Known::from(&access(true, true, true, "none"))));
        assert_eq!(g.check_recording(Need::Voice).await, Ok(()), "starts at once");
        for _ in 0..50 {
            if asked.lock().unwrap().0 == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(*asked.lock().unwrap(), (1, 0), "asked with use meanwhile");
        // The recording isn't turned into text, and the next start waits for the answer.
        assert_eq!(g.allows_now(Need::Voice), Err(Refusal::NoVoice));
        assert_eq!(g.check_recording(Need::Voice).await, Err(Refusal::NoVoice));
        assert_eq!(*asked.lock().unwrap(), (2, 0));
    }

    #[tokio::test]
    async fn a_change_lifts_voices_held_refusal() {
        let (out, _rx) = Out::capture();
        let g = HopeGate::for_test(out, Duration::from_millis(200));
        let lifted = std::sync::Arc::new(Mutex::new(0));
        let l = lifted.clone();
        g.when_changed(move || *l.lock().unwrap() += 1);
        g.answer(&access(true, false, false, "none")).unwrap();
        g.answer(&access(true, false, false, "none")).unwrap();
        assert_eq!(*lifted.lock().unwrap(), 1, "the same news twice is one change");
        g.answer(&access(true, true, true, "none")).unwrap();
        assert_eq!(*lifted.lock().unwrap(), 2, "credits arrived");
    }

    #[tokio::test]
    async fn an_answer_for_nobody_is_an_error_but_still_news() {
        let (out, _rx) = Out::capture();
        let g = HopeGate::for_test(out, Duration::from_millis(200));
        let mut late = access(true, true, true, "none");
        late["requestId"] = json!("gone");
        assert!(g.answer(&late).is_err());
        assert_eq!(g.allows_now(Need::HopeAi), Ok(()));
    }
}

/// The gate through the core's own methods, with a stand-in for the app answering `hope.access`.
#[cfg(test)]
mod through_the_core {
    use std::sync::Arc;

    use serde_json::{json, Value};
    use tokio::sync::mpsc;

    use super::*;
    use crate::{agent, app::App};

    struct Rig {
        app: Arc<App>,
        /// What the stand-in app answers; None: it doesn't answer.
        reply: Arc<Mutex<Option<Value>>>,
        /// `hope.access` asks: (with use, without).
        asked: Arc<Mutex<(u32, u32)>>,
        seen: mpsc::UnboundedReceiver<Value>,
        /// Events read while waiting for a reply.
        kept: Vec<Value>,
        next: u64,
    }

    impl Rig {
        fn new() -> Rig {
            let dir = std::env::temp_dir().join(format!("hope-gate-{}", crate::app::new_id()));
            std::fs::create_dir_all(&dir).unwrap();
            let store = crate::store::Store::open(&dir.join("t.db")).unwrap();
            let (out, mut rx) = Out::capture();
            let mut app = App::new(out.clone(), store, dir);
            app.hope_gate = HopeGate::for_test(out, Duration::from_millis(400));
            let app = Arc::new(app);
            let reply: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));
            let asked = Arc::new(Mutex::new((0, 0)));
            let (tx, seen) = mpsc::unbounded_channel();
            let (a, r, c) = (app.clone(), reply.clone(), asked.clone());
            tokio::spawn(async move {
                while let Some(line) = rx.recv().await {
                    let m: Value = serde_json::from_str(&line).unwrap();
                    if m["event"] != "hope.access" {
                        let _ = tx.send(m);
                        continue;
                    }
                    {
                        let mut n = c.lock().unwrap();
                        if m["use"] == true { n.0 += 1 } else { n.1 += 1 }
                    }
                    let Some(mut params) = r.lock().unwrap().clone() else { continue };
                    params["requestId"] = m["requestId"].clone();
                    let line = json!({ "id": 0, "method": "hope.accessResult", "params": params }).to_string();
                    tokio::spawn(crate::protocol::dispatch(a.clone(), line));
                }
            });
            Rig { app, reply, asked, seen, kept: Vec::new(), next: 100 }
        }

        fn plan(&self, own: bool, hope: bool) {
            *self.reply.lock().unwrap() = Some(json!({ "access": { "ownAgent": own, "hopeAI": hope, "voice": hope, "topUp": "none" } }));
        }

        async fn call(&mut self, method: &str, params: Value) -> Result<Value, String> {
            self.next += 1;
            let id = self.next;
            crate::protocol::dispatch(self.app.clone(), json!({ "id": id, "method": method, "params": params }).to_string()).await;
            loop {
                let m = tokio::time::timeout(Duration::from_secs(5), self.seen.recv()).await.expect("a reply").unwrap();
                if m.get("id") == Some(&json!(id)) {
                    return match m.get("error") {
                        Some(e) => Err(e.as_str().unwrap_or("").to_string()),
                        None => Ok(m["result"].clone()),
                    };
                }
                self.kept.push(m);
            }
        }

        /// The `hope.refused` events since the last look.
        fn refused(&mut self) -> Vec<(String, String)> {
            let mut out = Vec::new();
            while let Ok(m) = self.seen.try_recv() {
                self.kept.push(m);
            }
            for m in std::mem::take(&mut self.kept) {
                if m["event"] == "hope.refused" {
                    out.push((m["kind"].as_str().unwrap().to_string(), m["origin"].as_str().unwrap().to_string()));
                }
            }
            out
        }

        fn said(&self, chat: &str) -> usize {
            self.app.db(|d| d.messages(chat)).unwrap().iter().filter(|m| m.role == "user").count()
        }
    }

    #[tokio::test]
    async fn nothing_runs_before_the_app_answers() {
        let mut r = Rig::new();
        let chat = r.app.create_thread(agent::ECHO, "t", None).unwrap();
        let e = r.call("threads.send", json!({ "id": chat.id, "text": "hello" })).await.unwrap_err();
        assert_eq!(e, Refusal::Unreachable.sentence());
        assert_eq!(r.said(&chat.id), 0, "the message isn't saved");
        assert!(!r.app.busy.lock().unwrap().contains(&chat.id), "and the chat isn't left working");
        assert_eq!(r.refused(), vec![("unreachable".to_string(), "user".to_string())]);
        assert_eq!(*r.asked.lock().unwrap(), (1, 0));
    }

    #[tokio::test]
    async fn signed_out_nothing_runs() {
        let mut r = Rig::new();
        *r.reply.lock().unwrap() = Some(json!({ "reason": "signed-out" }));
        let chat = r.app.create_thread(agent::ECHO, "t", None).unwrap();
        let e = r.call("threads.send", json!({ "id": chat.id, "text": "hello" })).await.unwrap_err();
        assert_eq!(e, Refusal::SignedOut.sentence());
        let e = r.call("voice.start", json!({ "source": "button" })).await.unwrap_err();
        assert_eq!(e, Refusal::SignedOut.sentence());
    }

    #[tokio::test]
    async fn the_own_agent_plan_runs_own_agents_only_and_has_no_voice() {
        let mut r = Rig::new();
        r.plan(true, false);
        let mine = r.app.create_thread(agent::ECHO, "t", None).unwrap();
        r.call("threads.send", json!({ "id": mine.id, "text": "hello" })).await.unwrap();
        assert_eq!(r.said(&mine.id), 1);
        let hopes = r.app.create_thread(crate::api_agent::HOPE_ENGINE, "t", None).unwrap();
        let e = r.call("threads.send", json!({ "id": hopes.id, "text": "hello" })).await.unwrap_err();
        assert_eq!(e, Refusal::NeedsHopeAi.sentence());
        assert_eq!(r.said(&hopes.id), 0);
        for (method, params) in [("voice.start", json!({ "source": "chord" })), ("voice.say", json!({ "text": "Hi" })), ("voice.streamOpen", json!({}))] {
            assert_eq!(r.call(method, params).await.unwrap_err(), Refusal::NoVoice.sentence(), "{method}");
        }
        let kinds: Vec<String> = r.refused().into_iter().map(|(k, _)| k).collect();
        assert_eq!(kinds, ["needs-hope-ai", "no-voice", "no-voice", "no-voice"]);
        // This computer's model isn't used either.
        let (text, note) = crate::voice::transcribe(&r.app, &vec![0.3; 16_000], 16_000, crate::sarvam::Words::AsSaid).unwrap();
        assert_eq!((text.as_str(), note), ("", Some(Refusal::NoVoice.sentence())));
    }

    #[tokio::test]
    async fn a_refused_handoff_leaves_no_chat_and_never_uses() {
        let mut r = Rig::new();
        r.plan(true, false);
        r.call("bots.save", json!({ "name": "Ops", "role": "Runs commands", "engine": crate::api_agent::HOPE_ENGINE })).await.unwrap();
        r.app.set_mode("run-command", "always").unwrap();
        let chat = r.app.create_thread(agent::ECHO, "t", None).unwrap();
        r.call("threads.send", json!({ "id": chat.id, "text": "ask Ops run echo hi" })).await.unwrap();
        let asked = |r: &Rig| r.app.db(|d| d.messages(&chat.id)).unwrap().iter().any(|m| m.role == "tool" && m.meta["output"].as_str().unwrap_or("").contains("Ops couldn't start"));
        for _ in 0..200 {
            if asked(&r) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(asked(&r), "the handoff says why it didn't start");
        let bots_chats = r.app.db(|d| d.list_threads()).unwrap().into_iter().filter(|t| crate::team::is_bot(&t.agent)).count();
        assert_eq!(bots_chats, 0, "no chat for the bot");
        assert_eq!(*r.asked.lock().unwrap(), (1, 0), "only the user's own message asked with use");
        assert!(r.refused().contains(&("needs-hope-ai".to_string(), "bot".to_string())));
    }

    #[tokio::test]
    async fn hopes_ai_is_picked_for_new_chats_once_when_started() {
        let mut r = Rig::new();
        let pick = |r: &Rig| r.app.db(|d| d.get_setting("pref.agent")).unwrap();
        let news = |selected: &str| json!({ "access": { "ownAgent": true, "hopeAI": true, "voice": true, "selected": selected, "topUp": "none" } });
        r.call("hope.accessResult", news("own_agent")).await.unwrap();
        assert_eq!(pick(&r), None);
        r.call("hope.accessResult", news("hope_ai")).await.unwrap();
        assert_eq!(pick(&r).as_deref(), Some(crate::api_agent::HOPE_ENGINE));
        // The user picks their own afterwards: it stays.
        r.call("prefs.set", json!({ "key": "agent", "value": "claude" })).await.unwrap();
        r.call("hope.accessResult", news("hope_ai")).await.unwrap();
        assert_eq!(pick(&r).as_deref(), Some("claude"));
    }

    #[tokio::test]
    async fn a_refused_schedule_leaves_no_chat_and_never_uses() {
        let mut r = Rig::new();
        let s = r.call("schedules.add", json!({ "prompt": "Sum up my day", "every": "daily", "agent": crate::api_agent::HOPE_ENGINE })).await.unwrap();
        let chats = r.app.db(|d| d.list_threads()).unwrap().len();
        r.plan(true, false);
        let e = r.call("schedules.run", json!({ "id": s["id"] })).await.unwrap_err();
        assert_eq!(e, Refusal::NeedsHopeAi.sentence());
        assert_eq!(r.app.db(|d| d.list_threads()).unwrap().len(), chats, "no empty chat");
        assert_eq!(r.refused(), vec![("needs-hope-ai".to_string(), "schedule".to_string())]);
        // With credits it runs, and schedules only ever looked.
        r.plan(true, true);
        *r.app.hope_gate.last.lock().unwrap() = None;
        let s2 = r.call("schedules.add", json!({ "prompt": "Sum up my day", "every": "daily", "agent": agent::ECHO })).await.unwrap();
        r.call("schedules.run", json!({ "id": s2["id"] })).await.unwrap();
        assert_eq!(r.asked.lock().unwrap().0, 0, "no top-up from a schedule");
    }
}

