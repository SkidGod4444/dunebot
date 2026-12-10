//! Host protocol: requests `{id?, method, params}` in, `{id, result}` / `{id, error}` and
//! `{event, ...}` lines out. The host sends ids and choices only; every decision is made here.

use std::sync::Arc;

use anyhow::{anyhow, bail};
use serde_json::{json, Value};
use tokio::{io::AsyncWriteExt, sync::mpsc};

use crate::{agent, app::App};

#[derive(Clone)]
pub struct Out(mpsc::UnboundedSender<String>);

impl Out {
    pub fn start() -> Self {
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            let mut stdout = tokio::io::stdout();
            while let Some(mut line) = rx.recv().await {
                line.push('\n');
                if let Err(e) = stdout.write_all(line.as_bytes()).await {
                    // Every later event and answer would be lost without a word: say so once.
                    eprintln!("hope-core: can't write to the app any more ({e}); events stop here");
                    break;
                }
                let _ = stdout.flush().await;
            }
        });
        Out(tx)
    }

    pub fn send(&self, v: Value) {
        let _ = self.0.send(v.to_string());
    }

    pub fn event(&self, name: &str, data: Value) {
        let mut v = match data {
            Value::Object(m) => Value::Object(m),
            other => json!({ "data": other }),
        };
        v["event"] = json!(name);
        self.send(v);
    }

    /// Tests: every line the core would print, to read back.
    #[cfg(test)]
    pub fn capture() -> (Self, mpsc::UnboundedReceiver<String>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Out(tx), rx)
    }

    fn reply(&self, id: Value, r: Result<Value, String>) {
        match r {
            Ok(result) => self.send(json!({ "id": id, "result": result })),
            Err(error) => self.send(json!({ "id": id, "error": error })),
        }
    }
}

pub async fn dispatch(app: Arc<App>, line: String) {
    let msg: Value = match serde_json::from_str(&line) {
        Ok(v) => v,
        Err(e) => {
            app.out.event("error", json!({ "message": format!("bad request line: {e}") }));
            return;
        }
    };
    let id = msg.get("id").cloned();
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("").to_string();
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    let r = handle(&app, &method, &params).await.map_err(|e| format!("{e:#}"));
    match id {
        Some(id) => app.out.reply(id, r),
        None => {
            if let Err(message) = r {
                app.out.event("error", json!({ "method": method, "message": message }));
            }
        }
    }
}

/// Voice refused by the user's Hope account: the windows are told (no falling back to this
/// computer's voice then), and the call fails in words that say why.
fn voice_refused(app: &App, r: crate::hope_gate::Refusal) -> anyhow::Error {
    app.hope_gate.tell(r, "user", None);
    anyhow!(r.sentence())
}

fn s<'a>(p: &'a Value, k: &str) -> anyhow::Result<&'a str> {
    p.get(k).and_then(Value::as_str).ok_or_else(|| anyhow!("missing \"{k}\""))
}

pub(crate) async fn handle(app: &Arc<App>, method: &str, p: &Value) -> anyhow::Result<Value> {
    Ok(match method {
        "hello" => json!({
            "version": env!("CARGO_PKG_VERSION"),
            "platform": std::env::consts::OS,
            "dataDir": app.data_dir,
        }),
        // Every chat as an agent: its state, and what it's filed under (app.rs `views`).
        "threads.list" => json!(app.views()?),
        "threads.create" => {
            let agent = p.get("agent").and_then(Value::as_str).unwrap_or("claude");
            let title = p.get("title").and_then(Value::as_str).unwrap_or("New chat");
            json!(app.create_thread(agent, title, p.get("cwd").and_then(Value::as_str))?)
        }
        "threads.get" => {
            let id = s(p, "id")?;
            let thread = app.view(app.db(|d| d.get_thread(id))?);
            let messages = app.db(|d| d.messages(id))?;
            json!({ "thread": thread, "messages": messages })
        }
        // With what's filed under it (what it asked your bots): left behind, those would turn into
        // agents of their own.
        "threads.delete" => {
            let id = s(p, "id")?;
            let under: Vec<String> = app.views()?.into_iter().filter(|t| t.parent.as_deref() == Some(id)).map(|t| t.id).collect();
            for t in under.iter().map(String::as_str).chain([id]) {
                agent::cancel(app, t).await?;
                app.delete_thread(t).await?;
            }
            json!({ "ok": true, "deleted": under.len() + 1 })
        }
        "threads.send" => {
            // From the bar: the answer is spoken and shown as a caption by the pointer (agent::SPOKEN_NOTE).
            let spoken = p.get("spoken").and_then(Value::as_bool).unwrap_or(false);
            agent::send(app.clone(), s(p, "id")?, s(p, "text")?, spoken, crate::asked::Origin::User).await?
        }
        "threads.cancel" => {
            agent::cancel(app, s(p, "id")?).await?;
            json!({ "ok": true })
        }
        "threads.changes" => {
            let id = s(p, "id")?;
            json!(app.db(|d| d.changes_open(id))?)
        }
        "threads.undo" => crate::undo::undo(app, s(p, "id")?).await?,
        // The user looked at the agent: a finished or failed turn is no longer news.
        // So have the chats filed under it (its bots' handoffs), which show in it.
        "threads.seen" => {
            let id = s(p, "id")?;
            let now = crate::store::now_ms();
            let under: Vec<String> = app.views()?.into_iter().filter(|t| t.parent.as_deref() == Some(id)).map(|t| t.id).collect();
            for t in under.iter().map(String::as_str).chain([id]) {
                app.db(|d| d.set_thread_seen(t, now))?;
            }
            // Each says so (its row under the agent shows its own state), then the agent.
            for t in &under {
                app.thread_changed(t);
            }
            app.thread_changed(id);
            json!({ "ok": true })
        }
        "threads.rename" => {
            let id = s(p, "id")?;
            let name: String = s(p, "title")?.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
            if name.is_empty() {
                anyhow::bail!("an agent needs a name");
            }
            if app.db(|d| d.rename_thread(id, &name))? == 0 {
                anyhow::bail!("no such agent");
            }
            crate::history::save(app, id);
            app.thread_changed(id);
            json!({ "ok": true })
        }
        // `engine`: and on another engine from now on (the bar's picker, for the main agent).
        "threads.fresh" => json!({ "message": app.start_fresh(s(p, "id")?, p.get("engine").and_then(Value::as_str)).await? }),
        // Another engine for an agent (the bar's picker: the main agent): fresh on it if it said anything.
        "threads.engine" => {
            app.move_engine(s(p, "id")?, s(p, "engine")?).await?;
            json!({ "ok": true })
        }
        // The agent ⌥⌘ talks to; `id` makes another one it.
        "threads.main" => json!(app.main_agent(p.get("id").and_then(Value::as_str))?),
        "approvals.respond" => app.respond(s(p, "id")?, s(p, "decision")?)?,
        // The app only (never a window): the picture asked for by a `screen.capture` event.
        "screen.result" => app.capture_result(p)?,
        // The app only: where the computer is, asked for by a `location.request` event.
        "location.result" => app.location_result(p)?,
        "calendar.result" => app.calendar_result(p)?,
        // The app only: the clipboard read or written for a `clipboard.request` event.
        "clipboard.result" => app.clipboard_result(p)?,
        // The app only: whether it may show notifications, asked by a `notifications.check` event (remind.rs).
        "notifications.result" => crate::remind::notifications_result(p)?,
        // The app only: whether the click asked for by an `input.click` event was made.
        "input.result" => app.input_result(p)?,
        // The app only: the user's selection, asked for by a `selection.request` event.
        "selection.result" => app.selection_result(p)?,
        "settings.get" => app.settings_json(),
        // The user's accounts (connectors/). Pages see states and names, never a sign-in.
        "connectors.list" => crate::connectors::list(app),
        "connectors.connect" => crate::connectors::connect(app, p)?,
        "connectors.cancel" => crate::connectors::cancel(app, p)?,
        "connectors.disconnect" => crate::connectors::disconnect(app, p)?,
        // The app only (never a page): a saved sign-in it unlocked, for a `connectors.need` event.
        "connectors.secret" => crate::connectors::receive(app, p)?,
        "settings.set" => {
            app.set_mode(s(p, "action")?, s(p, "mode")?)?;
            app.settings_json()
        }
        "prefs.set" => {
            let (key, value) = (s(p, "key")?, s(p, "value")?);
            app.set_pref(key, value)?;
            // The engine for new agents: a main agent with nothing said yet goes with it.
            if key == "agent" {
                app.main_follows_new(value).await;
            }
            app.settings_json()
        }
        "voice.status" => crate::voice::status(app),
        "voice.prepare" => crate::voice::prepare(app),
        "voice.test" => {
            let app = app.clone();
            tokio::task::spawn_blocking(move || crate::voice::test(&app)).await??
        }
        "voice.start" => {
            // The bar, the hold keys and dictation: voice comes with Hope's AI (hope_gate.rs).
            if let Err(r) = app.hope_gate.check_recording(crate::hope_gate::Need::Voice).await {
                return Err(voice_refused(app, r));
            }
            let n = crate::voice::start(app, p.get("source").and_then(Value::as_str).unwrap_or("button"))?;
            json!({ "ok": true, "recording": n })
        }
        "voice.stop" => {
            crate::voice::stop(app);
            json!({ "ok": true })
        }
        "voice.cancel" => {
            crate::voice::cancel(app);
            json!({ "ok": true })
        }
        // The app only (never a page), at launch with the mic allowed: the microphone made ready, not
        // started (the first open after launch took ~2 s on a Mac and lost short holds).
        "voice.warm" => {
            crate::voice::warm();
            json!({ "ok": true })
        }
        // The app only (never a page): it's unlocking the voice keys (true) or done (false); a
        // recording's text waits for them (sarvam.rs).
        "voice.keysComing" => {
            app.sarvam.keys_coming(p.get("on").and_then(Value::as_bool).unwrap_or(false));
            json!({ "ok": true })
        }
        // The app only (never a page): hands over the Sarvam key, or takes it back with null.
        "voice.key" => {
            app.sarvam.set_key(p.get("key").and_then(Value::as_str).map(String::from))?;
            crate::voice::status(app)
        }
        // The app only (never a page): hands over the Deepgram key (English answers in an American
        // voice), or takes it back with null.
        "voice.deepgramKey" => {
            let key = p.get("key").and_then(Value::as_str).map(String::from);
            if key.is_none() {
                for (_, h) in app.sarvam.streams.lock().unwrap().drain() {
                    h.close();
                }
            }
            app.deepgram.set_key(key)?;
            json!({ "ok": true })
        }
        // A sentence or two of an answer, read aloud whole: base64 MP3. English by Deepgram's American
        // voice when its key is saved (Sarvam if Deepgram fails), anything else by Sarvam.
        "voice.say" => {
            if let Err(r) = app.hope_gate.check(crate::hope_gate::Need::Voice, crate::hope_gate::How::Look).await {
                return Err(voice_refused(app, r));
            }
            let text = s(p, "text")?.to_string();
            let sarvam = app.sarvam_on();
            // An answer to a Hindi or Hinglish question: English on the card, Hinglish aloud.
            if sarvam && app.sarvam.hinglish_answer() && crate::deepgram::is_english(&text) {
                let spoken = crate::speak_stream::hinglish_or_english(app, &text).await;
                let app = app.clone();
                let audio = tokio::task::spawn_blocking(move || app.sarvam.say_as(&spoken, "hi-IN", 1500)).await??;
                return Ok(json!({ "audio": audio, "type": "audio/mpeg" }));
            }
            let american = app.deepgram_on() && crate::deepgram::is_english(&text);
            if !american && !sarvam {
                anyhow::bail!("Sarvam is off");
            }
            let app = app.clone();
            let audio = tokio::task::spawn_blocking(move || {
                if american {
                    match app.deepgram.say(&text) {
                        // (hope-server's refusal holds for Sarvam too: it's refused without asking.)
                        Err(e) if sarvam => {
                            eprintln!("hope-core: voice: Deepgram couldn't read a sentence ({e:#}); Sarvam reads it");
                            app.sarvam.say(&text)
                        }
                        r => r,
                    }
                } else {
                    app.sarvam.say(&text)
                }
            })
            .await??;
            json!({ "audio": audio, "type": "audio/mpeg" })
        }
        // Streaming reading aloud: open one per answer (connects at once), then a sentence at a time.
        // Audio arrives as `voice.audio` events; no "done" is waited for, so the card decides.
        // Voice through hope-server (hope_voice.rs): where it is and whether someone is signed in,
        // and the session tokens the core asked for (for this process only, never a window).
        "hope.voice" => app.hope_voice.set(p)?,
        "hope.tokenResult" => app.hope_voice.answer(p)?,
        "hope.accessResult" => {
            let r = app.hope_gate.answer(p);
            crate::hope_gate::select_at_first(app, p).await;
            r?
        }
        "voice.streamOpen" => {
            if let Err(r) = app.hope_gate.check(crate::hope_gate::Need::Voice, crate::hope_gate::How::Look).await {
                return Err(voice_refused(app, r));
            }
            if !app.sarvam_on() && !app.deepgram_on() {
                anyhow::bail!("Sarvam is off");
            }
            json!({ "stream": crate::speak_stream::open(app)? })
        }
        "voice.streamSay" => {
            if !app.sarvam_on() && !app.deepgram_on() {
                anyhow::bail!("Sarvam is off");
            }
            crate::speak_stream::say(app, s(p, "stream")?, s(p, "text")?).await?;
            json!({ "ok": true })
        }
        "voice.streamClose" => {
            crate::speak_stream::close(app, s(p, "stream")?);
            json!({ "ok": true })
        }
        // The app only, for tests: a WAV file through the same path as push-to-talk.
        "voice.transcribeFile" => {
            if let Err(r) = app.hope_gate.check(crate::hope_gate::Need::Voice, crate::hope_gate::How::Use).await {
                return Err(voice_refused(app, r));
            }
            let file = s(p, "path")?.to_string();
            let words = crate::dictation::words_for(p.get("source").and_then(Value::as_str).unwrap_or(""));
            let app = app.clone();
            tokio::task::spawn_blocking(move || -> anyhow::Result<Value> {
                let (samples, rate) = crate::voice::read_wav(&std::fs::read(&file)?)?;
                let (text, note) = crate::voice::transcribe(&app, &samples, rate, words)?;
                Ok(json!({ "text": text, "note": note }))
            })
            .await??
        }
        "agents.list" => agent::list_agents().await,
        // The app says which API keys are saved (never the keys: they stay in the app).
        "apiAgents.status" => crate::api_agent::set_status(p),
        // The user's bots (team.rs): picked like agents, each with a role and the engine it runs on.
        // Each chat's and bot's mascot, as first drawn (ui/src/mascot/saved.ts).
        "looks.list" => app.looks()?,
        "looks.keep" => app.keep_look(s(p, "id")?, p.get("look"))?,
        "bots.list" => crate::team::list(app),
        "bots.save" => json!(crate::team::save(app, p)?),
        "bots.delete" => {
            let id = s(p, "id")?;
            let bot = crate::team::delete(app, id)?;
            // The main agent ran as this bot: back on the engine the bot ran on, as the bar's pick
            // goes (else ⌥⌘ would only hear "this chat's bot was deleted"); still working, once
            // that turn ends.
            if let Some(main) = app.main_thread().filter(|t| t.agent == id) {
                if app.busy.lock().unwrap().contains(&main.id) {
                    app.move_engine_when_free(&main.id, id, &bot.engine);
                } else if let Err(e) = app.move_engine(&main.id, &bot.engine).await {
                    eprintln!("hope-core: the main agent stays on the deleted bot: {e}");
                }
            }
            json!({ "ok": true })
        }
        // Stops every chat that's working: its command's process group, the agent's turn, open cards.
        "agents.stopAll" => {
            let ids: Vec<String> = app.busy.lock().unwrap().iter().cloned().collect();
            for id in &ids {
                agent::cancel(app, id).await?;
            }
            json!({ "stopped": ids.len() })
        }
        "ledger.list" => json!(app.db(|d| d.ledger_list(200))?),
        "schedules.list" => json!(app.db(|d| d.schedules(None))?),
        "schedules.add" => json!(crate::schedule::add(app, p)?),
        "schedules.set" => {
            let id = p.get("id").and_then(Value::as_i64).ok_or_else(|| anyhow::anyhow!("missing \"id\""))?;
            let on = p.get("enabled").and_then(Value::as_bool).ok_or_else(|| anyhow::anyhow!("missing \"enabled\""))?;
            json!(crate::schedule::set(app, id, on)?)
        }
        "schedules.delete" => {
            let id = p.get("id").and_then(Value::as_i64).ok_or_else(|| anyhow::anyhow!("missing \"id\""))?;
            app.db(|d| d.schedule_delete(id))?;
            json!({ "ok": true })
        }
        "schedules.run" => {
            let id = p.get("id").and_then(Value::as_i64).ok_or_else(|| anyhow::anyhow!("missing \"id\""))?;
            let s = app.db(|d| d.schedule_get(id))?;
            crate::schedule::run(app, &s).await?
        }
        // Permissions › Phone (telegram.rs): the bot, the pairing code, the paired chat, the two switches.
        "phone.status" => app.phone.status(app),
        "phone.set" => {
            let on = p.get("on").and_then(Value::as_bool).ok_or_else(|| anyhow!("missing \"on\""))?;
            app.phone.set_switch(app, s(p, "key")?, on)?;
            app.phone.status(app)
        }
        "phone.unpair" => {
            app.phone.unpair(app);
            app.phone.status(app)
        }
        // The app only (never a page): hands over the Telegram bot token, or takes it back with null.
        "phone.token" => {
            app.phone.set_token(app, p.get("key").and_then(Value::as_str).map(String::from))?;
            app.phone.status(app)
        }
        "fixes.list" => json!(app.db(|d| d.fixes(None))?),
        "fixes.add" => {
            let thread = p.get("threadId").and_then(Value::as_str);
            let text = |k: &str| p.get(k).and_then(Value::as_str);
            json!(crate::fixes::add(app, thread, text("failure").unwrap_or(""), text("detail"), s(p, "fix")?)?)
        }
        "fixes.set" => {
            let id = p.get("id").and_then(Value::as_i64).ok_or_else(|| anyhow::anyhow!("missing \"id\""))?;
            let on = p.get("enabled").and_then(Value::as_bool).ok_or_else(|| anyhow::anyhow!("missing \"enabled\""))?;
            app.db(|d| d.fix_set(id, on))?;
            json!({ "ok": true })
        }
        "fixes.delete" => {
            let id = p.get("id").and_then(Value::as_i64).ok_or_else(|| anyhow::anyhow!("missing \"id\""))?;
            app.db(|d| d.fix_delete(id))?;
            json!({ "ok": true })
        }
        // The app only: Right ⌥ let go or used for a shortcut, and a test's words (dictation.rs).
        m if m.starts_with("dictation.") => crate::dictation::handle(app, m, p).await?,
        "" => bail!("missing \"method\""),
        _ => bail!("unknown method \"{method}\""),
    })
}
