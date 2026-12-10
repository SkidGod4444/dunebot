//! Hope's API agent: Claude or OpenAI with the user's own API key, or Hope's AI (Claude through
//! hope-server, paid from the user's Hope credits), without codemax.
//!
//! The agent runs in the app (an Electron utility process, agent-host/host.mjs), because the app
//! keeps the keys locked with the system's keychain and hands a key only to that process: the core
//! never holds one. For a chat on one of these engines the core opens a one-time loopback port,
//! asks the app to start the agent (`apiAgent.start` with the port and a one-time token), and takes
//! the first connection that says the token. From then on it is driven like codemax (agent.rs):
//! the same `configure`, `prompt` and `cancel`, and its only tools are this chat's MCP endpoint.
//!
//! What leaves this computer: the chat (the instructions, what the user asks, what the tools
//! return, pictures of the screen included) goes to Anthropic or OpenAI, as it does for the coding
//! agents codemax runs; on Hope's AI it goes to Anthropic through hope-server, which keeps only the
//! token counts. Nothing goes until the user picks one of these agents and has saved a key, or (Hope's
//! AI) the app says they're signed in to a build that has the server.

use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::Duration,
};

use anyhow::anyhow;
use serde_json::{json, Value};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    net::TcpListener,
};

use crate::{
    agent::Codemax,
    app::{new_id, App},
    store::Thread,
};

/// (engine id, name shown, provider, default model).
pub const ENGINES: [(&str, &str, &str, &str); 3] = [
    ("hope-ai", "Hope's AI", "hope", "claude-opus-5-5"),
    ("anthropic-api", "Claude (your API key)", "anthropic", "claude-opus-5-5"),
    ("openai-api", "OpenAI (your API key)", "openai", "gpt-6.2-astra"),
];

/// The Claude API engine's id.
pub const CLAUDE_ENGINE: &str = "anthropic-api";
/// Hope's AI: Claude through hope-server, which serves (and prices) only Opus 5.5 for the main
/// agent and `BOT_MODELS` for the working agents, whatever Settings › AI says.
pub const HOPE_ENGINE: &str = "hope-ai";

/// Whether an engine runs Claude models this code picks (a bot's Sonnet 5.5 or Haiku 5.5).
pub fn runs_claude(engine: &str) -> bool {
    engine == CLAUDE_ENGINE || engine == HOPE_ENGINE
}

/// What a working agent (a bot, and the chats it's handed tasks in) runs on there: (model, name
/// shown), the first the default. The main agent and the user's own chats keep Settings › AI's
/// model. The user's choice (2026-12-09): Opus 5.5 for the main agent, Sonnet 5.5 or Haiku 5.5 for
/// the working agents.
pub const BOT_MODELS: [(&str, &str); 2] = [("claude-sonnet-5-5", "Sonnet 5.5"), ("claude-haiku-5-5", "Haiku 5.5")];

/// How long the app has to start the agent and for it to connect.
const START_WAIT: Duration = Duration::from_secs(30);
/// A reopened chat's earlier messages handed to a new agent: at most this many, this many characters.
const HISTORY_MESSAGES: usize = 40;
const HISTORY_CHARS: usize = 60_000;

/// Which providers have a key saved, as the app last said (`apiAgents.status`). The keys themselves
/// stay in the app.
static SAVED: LazyLock<Mutex<HashMap<String, bool>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn provider(engine: &str) -> Option<&'static str> {
    ENGINES.iter().find(|e| e.0 == engine).map(|e| e.2)
}

fn default_model(provider: &str) -> &'static str {
    ENGINES.iter().find(|e| e.2 == provider).map(|e| e.3).unwrap_or("")
}

/// The pref holding a provider's model ("agent.anthropicModel").
pub fn model_pref(provider: &str) -> String {
    format!("agent.{provider}Model")
}

/// A model name as a provider writes it: letters, digits, dots, dashes, underscores, colons, slashes.
pub fn check_model(value: &str) -> anyhow::Result<()> {
    let ok = !value.is_empty() && value.len() <= 100 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-:/".contains(&b));
    if !value.is_empty() && !ok {
        anyhow::bail!("a model name is letters, digits and . _ - : / only");
    }
    Ok(())
}

pub fn model(app: &App, provider: &str) -> String {
    if provider == "hope" {
        return default_model(provider).to_string();
    }
    app.db(|d| d.get_setting(&format!("pref.{}", model_pref(provider))))
        .ok()
        .flatten()
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| default_model(provider).to_string())
}

/// `apiAgents.status` from the app: {"anthropic": true, "openai": false, "hope": true} (Hope's AI:
/// signed in, in a build that has the server).
/// Hope's AI is listed only once the app has said anything about it: a build without hope-server
/// never does.
pub fn set_status(p: &Value) -> Value {
    let mut saved = SAVED.lock().unwrap();
    for (_, _, prov, _) in ENGINES {
        if let Some(v) = p.get(prov).and_then(Value::as_bool) {
            saved.insert(prov.to_string(), v);
        }
    }
    json!({ "ok": true })
}

fn saved(provider: &str) -> bool {
    SAVED.lock().unwrap().get(provider).copied().unwrap_or(false)
}

/// The agent picker's rows: one per provider, ready once a key is saved (Hope's AI: once signed
/// in; not listed at all in a build without hope-server).
pub fn list() -> Vec<Value> {
    let hope_known = SAVED.lock().unwrap().contains_key("hope");
    ENGINES
        .iter()
        .filter(|(_, _, prov, _)| *prov != "hope" || hope_known)
        .map(|(id, name, prov, _)| {
            let ready = saved(prov);
            let mut row = json!({ "id": id, "name": name, "installed": ready, "api": true });
            if !ready {
                row["note"] = json!(if *prov == "hope" { "Sign in to Hope in Settings › Account" } else { "Add a key in Settings › AI" });
            }
            row
        })
        .collect()
}

/// Asks the app to start the agent and takes its connection.
pub async fn start(app: &App, provider: &str) -> anyhow::Result<Codemax> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let token = format!("{}{}", new_id(), new_id());
    let request = new_id();
    app.out.event("apiAgent.start", json!({ "requestId": request, "port": port, "token": token, "provider": provider }));
    let accepted = tokio::time::timeout(START_WAIT, async {
        loop {
            let (stream, _) = listener.accept().await?;
            let _ = stream.set_nodelay(true);
            let mut reader = BufReader::new(stream);
            let mut first = String::new();
            // Anything that doesn't say the token at once is dropped; the right one may still come.
            match tokio::time::timeout(Duration::from_secs(5), reader.read_line(&mut first)).await {
                Ok(Ok(_)) if first.trim_end() == token => return Ok::<_, std::io::Error>(reader),
                _ => continue,
            }
        }
    })
    .await;
    let reader = match accepted {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => return Err(anyhow!("Hope's agent couldn't connect: {e}")),
        Err(_) => {
            app.out.event("apiAgent.stop", json!({ "requestId": request }));
            return Err(anyhow!("Hope's agent didn't start within 30 s."));
        }
    };
    // The reader may hold bytes past the token line (the agent's "ready"): keep them.
    let buffered = reader.buffer().to_vec();
    let (read, write) = reader.into_inner().into_split();
    let read = std::io::Cursor::new(buffered).chain(read);
    let out = app.out.clone();
    Codemax::start(
        "Hope's agent",
        Box::new(read),
        Box::new(write),
        None,
        Some(Box::new(move || out.event("apiAgent.stop", json!({ "requestId": request })))),
    )
    .await
}

/// What a new agent for a reopened chat is told: the chat so far as plain text (the user's
/// messages and the answers), without the message being sent now.
pub fn history(app: &App, thread: &Thread) -> Value {
    let Ok(mut msgs) = app.db(|d| d.messages(&thread.id)) else { return json!([]) };
    // The message this turn is for is already stored; it goes as the prompt.
    if msgs.last().is_some_and(|m| m.role == "user") {
        msgs.pop();
    }
    let mut kept: Vec<Value> = Vec::new();
    let mut chars = 0;
    for m in msgs.iter().rev() {
        // "Start fresh": nothing said before it goes to the engine.
        if m.role == "note" && m.meta.get("kind").and_then(Value::as_str) == Some("fresh") {
            break;
        }
        if m.role != "user" && m.role != "assistant" {
            continue;
        }
        let text = m.text.trim();
        if text.is_empty() {
            continue;
        }
        chars += text.len();
        if kept.len() >= HISTORY_MESSAGES || chars > HISTORY_CHARS {
            break;
        }
        kept.push(json!({ "role": m.role, "text": text }));
    }
    kept.reverse();
    // A conversation starts with what the user said.
    while kept.first().is_some_and(|m| m["role"] != "user") {
        kept.remove(0);
    }
    Value::Array(kept)
}

/// How hard a working agent thinks (Claude's `effort`). Sonnet 5.5 thinks at "high" unless told,
/// Opus 5.5 and Haiku 5.5 at "medium"; thinking is billed as output, so bots ask for "medium", where
/// Anthropic suggests starting for multi-step tool use. The main agent and the user's chats keep
/// the model's own.
pub const BOT_EFFORT: &str = "medium";

/// A bot's model, if this chat runs as a working agent on Claude: a bot's chat, not the main agent's.
fn working_model(app: &App, thread: &Thread, provider: &str) -> Option<String> {
    let main = app.main_thread().is_some_and(|m| m.id == thread.id);
    ((provider == "anthropic" || provider == "hope") && !main).then(|| crate::team::bot_model(app, &thread.agent)).flatten()
}

/// The model this chat runs on: a bot's own on Claude, except in the main agent's chat, which keeps
/// Settings › AI's model whatever it runs on; every other chat, Settings › AI's.
pub fn model_for(app: &App, thread: &Thread, provider: &str) -> String {
    working_model(app, thread, provider).unwrap_or_else(|| model(app, provider))
}

/// The effort this chat asks for: `BOT_EFFORT` as a working agent, else none (the model's own).
pub fn effort_for(app: &App, thread: &Thread, provider: &str) -> Option<&'static str> {
    working_model(app, thread, provider).map(|_| BOT_EFFORT)
}

/// What a running agent was started with that a chat may change: a different one needs a new agent.
pub fn run_key(app: &App, thread: &Thread, provider: &str) -> String {
    format!("{} {}", model_for(app, thread, provider), effort_for(app, thread, provider).unwrap_or(""))
}

/// `configure`'s extra fields for this engine.
pub fn configure_fields(app: &App, thread: &Thread, provider: &str) -> Value {
    let mut f = json!({ "provider": provider, "model": model_for(app, thread, provider), "history": history(app, thread) });
    if let Some(e) = effort_for(app, thread, provider) {
        f["effort"] = json!(e);
    }
    f
}
