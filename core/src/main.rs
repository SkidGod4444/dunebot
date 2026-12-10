//! Hope core: owns every decision. The Electron shell only draws what this process says.
//!
//! Host protocol: one JSON object per line on stdin/stdout (see docs/protocol.md).
//! Agent tools: a loopback MCP endpoint, one bearer token per chat (see mcp.rs).

mod agent;
mod api_agent;
mod asked;
mod connectors;
mod dictation;
mod fixes;
mod keys;
mod lookonly;
mod macapps;
mod app;
mod deepgram;
mod hope_gate;
mod hope_voice;
mod history;
mod mcp;
mod policy;
mod protocol;
mod remind;
mod sarvam;
mod speak_stream;
mod schedule;
mod store;
mod team;
mod telegram;
mod tools;
mod undo;
mod voice;

use std::{path::PathBuf, sync::Arc};

use tokio::io::{AsyncBufReadExt, BufReader};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // A setting under the old name (DUNEBOT_DATA_DIR and the like) would be skipped without a word,
    // and a test meant for a scratch folder would use the real one: stop instead.
    let old = old_settings(std::env::vars_os().filter_map(|(k, _)| k.into_string().ok()));
    if !old.is_empty() {
        let now: Vec<String> = old.iter().map(|k| k.replacen("DUNEBOT_", "HOPE_", 1)).collect();
        eprintln!("hope-core: stopped: {} from before the rename to Hope, read by nothing now. Use {}.", old.join(", "), now.join(", "));
        std::process::exit(2);
    }
    let data_dir = std::env::var_os("HOPE_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            // Hope starts fresh: the folders from before the renames ("Deskmate", "Dunebot") stay
            // where they are, untouched, and agents are kept out of them (policy.rs).
            dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("Hope")
        });
    std::fs::create_dir_all(&data_dir)?;

    let out = protocol::Out::start();
    let store = store::Store::open(&data_dir.join("hope.db"))?;
    let app = Arc::new(app::App::new(out, store, data_dir));
    #[cfg(feature = "voice")]
    if let [_, flag, file] = std::env::args().collect::<Vec<_>>().as_slice() {
        if flag == "--transcribe" {
            let (app, file) = (app.clone(), file.clone());
            tokio::task::spawn_blocking(move || voice::cli(&app, &file)).await??;
            tokio::time::sleep(std::time::Duration::from_millis(100)).await; // let stdout flush
            return Ok(());
        }
    }
    let port = mcp::serve(app.clone()).await?;
    app.set_mcp_port(port);
    agent::spawn_reaper(app.clone());
    schedule::spawn(app.clone());
    // Quick reminders the user set (remind.rs): shown at their time, or late and marked missed.
    remind::spawn(app.clone());
    // The user's Telegram bot (Permissions › Phone): polls once the app hands over its token.
    telegram::spawn(app.clone());
    {
        let app = app.clone();
        tokio::task::spawn_blocking(move || history::backfill(&app));
    }
    // The chord (macOS; ⌥⌘ unless Settings picks other keys): only when the desktop app asks for it,
    // never in tests.
    if std::env::var("HOPE_CHORD").as_deref() == Ok("1") {
        let chosen = app.db(|d| d.get_setting("pref.keys.chord")).ok().flatten();
        keys::choose(chosen.as_deref());
        let rt = tokio::runtime::Handle::current();
        let app2 = app.clone();
        let on = keys::watch(move |fire| {
            let app = app2.clone();
            rt.spawn(async move { on_chord(&app, fire) });
        });
        app.out.event("chord.ready", serde_json::json!({ "available": on, "keys": keys::chosen().1 }));
        // Dictation: Right ⌥ held alone types what you say (dictation.rs), watched beside the chord.
        dictation::start(&app);
    }
    app.out.event(
        "ready",
        serde_json::json!({ "version": env!("CARGO_PKG_VERSION"), "platform": std::env::consts::OS }),
    );

    // The host owns our lifetime: when it closes stdin, we stop.
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let app = app.clone();
        tokio::spawn(async move { protocol::dispatch(app, line).await });
    }
    Ok(())
}

/// Tells the desktop app; it opens the bar on a tap and, on a hold, starts listening once it has
/// checked the microphone permission (opening the mic before that would trigger the system's
/// permission box mid-sentence and lose what you said).
fn on_chord(app: &std::sync::Arc<app::App>, fire: keys::Fire) {
    use keys::Fire;
    let kind = match fire {
        Fire::Tap => "tap",
        Fire::HoldStart => "hold-start",
        Fire::HoldEnd => "hold-end",
        Fire::HoldCancel => "hold-cancel",
    };
    app.out.event("chord", serde_json::json!({ "kind": kind }));
}

/// The settings still under the app's old name (DUNEBOT_…), sorted.
fn old_settings(keys: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut old: Vec<String> = keys.into_iter().filter(|k| k.starts_with("DUNEBOT_")).collect();
    old.sort();
    old
}

#[cfg(test)]
mod tests {
    #[test]
    fn settings_under_the_old_name_are_found() {
        let keys = ["HOPE_DATA_DIR", "DUNEBOT_DATA_DIR", "PATH", "DUNEBOT_CODEMAX", "MY_DUNEBOT_X"].map(String::from);
        assert_eq!(super::old_settings(keys), ["DUNEBOT_CODEMAX", "DUNEBOT_DATA_DIR"]);
        assert!(super::old_settings(["HOPE_DATA_DIR".to_string()]).is_empty());
    }
}
