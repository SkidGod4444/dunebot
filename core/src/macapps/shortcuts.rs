//! The user's Apple Shortcuts: list them, and run one after the user allows it on a card, every
//! time (`Action::once_only`: no "Always", no "for this chat"; the user's choice, 2026-12-01). A
//! shortcut does whatever it was built to do and Dune Bot can't see inside it, so the card says so.
//!
//! Through macOS's own `shortcuts` command, run by the core: `shortcuts list` gives each name with
//! its id, and a run is by that id, found in a fresh list. The agent names a shortcut; anything not
//! in the list is refused, and so is a name two shortcuts share. The names are seen only in the
//! user's own chats; a run only once the user has said "shortcut" in the chat, or one of their
//! messages holds every word of that shortcut's name ("turn on the lights" → "Lights On"; asked.rs, the
//! user's choice, 2026-12-02). So a schedule, a bot or a web page can't start one. What comes back
//! (names, a shortcut's output) is fenced as data.
//!
//! DUNEBOT_SHORTCUTS: a stand-in for the `shortcuts` command (tests, other systems).
//! DUNEBOT_SHORTCUTS_WAIT_SECS: how long a run may take (default 120).

use std::time::Duration;

use serde_json::{json, Value};
use tokio::process::Command;

use super::{fenced, notes::one_line, notes::query_words, MAX_ANSWER};
use crate::{app::App, asked::MacApp, policy::Action, store::Thread};

pub const LIST: &str = "list_shortcuts";
pub const RUN: &str = "run_shortcut";

const MAX_INPUT: usize = 10_000;
const MAX_NAME: usize = 200;
/// Folders looked at (each is one `shortcuts list`).
const MAX_FOLDERS: usize = 50;

pub fn owns(name: &str) -> bool {
    matches!(name, LIST | RUN)
}

pub fn stand_in() -> Option<String> {
    std::env::var("DUNEBOT_SHORTCUTS").ok().filter(|s| !s.is_empty())
}

pub fn tools() -> Vec<Value> {
    vec![
        json!({
            "name": LIST,
            "description": "List the user's Apple Shortcuts (the Shortcuts app on this Mac): each one's name and folder. Use it when the user asks for a shortcut or for something one of theirs may do (\"run my Focus shortcut\", \"turn on the lights\"). Only in the user's own chats, not a schedule's or another bot's. Words narrow the list (all must be in the name). Then run_shortcut runs one by its exact name.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Words in the shortcut's name (optional)" },
                    "folder": { "type": "string", "description": "Only this folder's shortcuts: its exact name (optional)" }
                }
            }
        }),
        json!({
            "name": RUN,
            "description": "Run one of the user's Apple Shortcuts by its exact name (from list_shortcuts), optionally with text as its input. The user allows each run on a card, every time; a shortcut does whatever it was built to do (it may send messages, change settings or control the home), and Dune Bot can't see inside it, so run only the one the user asked for. Only when the user said \"shortcut\" in this conversation or one of their messages holds every word of its name (\"turn on the lights\" runs \"Lights On\"); otherwise it's refused and you say how to ask. Returns the text the shortcut gave back, if any. A shortcut that asks the user something waits for them in Shortcuts.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "The shortcut's exact name" },
                    "input": { "type": "string", "description": "Text the shortcut gets as its input (optional)" }
                },
                "required": ["name"]
            }
        }),
    ]
}

pub async fn call(app: &App, thread: &Thread, name: &str, args: &Value) -> Result<String, String> {
    match name {
        LIST => list(app, thread, args).await,
        RUN => run(app, thread, args).await,
        _ => Err(format!("Dune Bot has no tool named \"{name}\".")),
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Shortcut {
    name: String,
    id: String,
    folder: String,
}

/// The user's rule (asked.rs): the names in the user's own chats; a run when their words name it.
fn refused(app: &App, thread: &Thread, action: Action, target: &str, check: Result<(), String>) -> Result<(), String> {
    check.inspect_err(|why| app.ledger(&thread.id, action, target, "blocked (not asked)", why))
}

async fn list(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let query = args.get("query").and_then(Value::as_str).unwrap_or("").trim();
    let folder = args.get("folder").and_then(Value::as_str).unwrap_or("").trim();
    let words = query_words(query, 8, 200)?;
    if folder.chars().count() > MAX_NAME {
        return Err("Give the folder's exact name.".into());
    }
    let what = match (words.is_empty(), folder.is_empty()) {
        (true, true) => "all shortcuts' names".to_string(),
        (false, _) => format!("shortcuts named with \"{}\"", words.join(" ")),
        (true, false) => "one folder's shortcuts".to_string(),
    };
    refused(app, thread, Action::ShortcutsRead, "Shortcuts: list", crate::asked::check_shortcuts_list(app, &thread.id))?;
    app.gate(&thread.id, Action::ShortcutsRead, "Shortcuts: list", &what).await?;
    let all = all_shortcuts().await?;
    let total = all.len();
    let lower: Vec<String> = words.iter().map(|w| w.to_lowercase()).collect();
    let found: Vec<&Shortcut> = all
        .iter()
        .filter(|s| lower.iter().all(|w| s.name.to_lowercase().contains(w)))
        .filter(|s| folder.is_empty() || s.folder.eq_ignore_ascii_case(folder))
        .collect();
    if total == 0 {
        return Ok("The user has no shortcuts in the Shortcuts app.".into());
    }
    if found.is_empty() {
        return Ok(format!("None of the user's {total} shortcuts matches. list_shortcuts with no words lists them all."));
    }
    let mut out = format!("{} of the user's {total} shortcuts:\n", found.len());
    for s in &found {
        let place = if s.folder.is_empty() { String::new() } else { format!(" (folder: {})", one_line(&s.folder, 60)) };
        out.push_str(&format!("\n- {}{place}", one_line(&s.name, 120)));
    }
    Ok(fenced(MacApp::Shortcuts, &out))
}

async fn run(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let name = args.get("name").and_then(Value::as_str).unwrap_or("").trim();
    let input = args.get("input").and_then(Value::as_str).unwrap_or("");
    if name.is_empty() || name.contains('\n') || name.chars().count() > MAX_NAME {
        return Err("Give the shortcut's exact name, as list_shortcuts gives it.".into());
    }
    if input.chars().count() > MAX_INPUT {
        return Err(format!("That input is too long for a shortcut from Dune Bot (at most {MAX_INPUT} characters)."));
    }
    let target = "Shortcuts: run a shortcut";
    // Not a schedule's or a bot's chat (before anything is asked of Shortcuts).
    refused(app, thread, Action::ShortcutsRun, target, crate::asked::check_shortcuts_list(app, &thread.id))?;
    if app.mode(Action::ShortcutsRun) == crate::policy::Mode::Never {
        app.ledger(&thread.id, Action::ShortcutsRun, target, "blocked by settings", "");
        return Err(format!("\"{}\" is turned off in Dune Bot's settings, so this was not done.", Action::ShortcutsRun.label()));
    }
    let all = all_shortcuts().await?;
    let s = pick(&all, name)?;
    refused(app, thread, Action::ShortcutsRun, target, crate::asked::check_shortcut_run(app, &thread.id, &s.name))?;
    let place = if s.folder.is_empty() { String::new() } else { format!(" (folder \"{}\")", one_line(&s.folder, 60)) };
    let card = format!("Shortcuts: run \"{}\"{place}", one_line(&s.name, 120));
    let shown = format!(
        "{}\n\nDune Bot can't see what this shortcut does: it does whatever it was built to do.",
        if input.trim().is_empty() { "No input.".to_string() } else { format!("Its input:\n{input}") }
    );
    app.gate(&thread.id, Action::ShortcutsRun, &card, &shown).await?;
    let ran = run_by_id(&s.id, input).await;
    let label = one_line(&s.name, 120);
    match ran {
        Ran::Done(out) if out.trim().is_empty() => Ok(format!("Ran the shortcut \"{label}\". It gave nothing back.")),
        Ran::Done(out) => Ok(format!("Ran the shortcut \"{label}\". What it gave back:\n{}", fenced(MacApp::Shortcuts, out.trim_end()))),
        Ran::Failed(why) => Err(format!("The shortcut \"{label}\" stopped with an error:\n{}", fenced(MacApp::Shortcuts, &why))),
        Ran::TimedOut(secs) => Err(format!(
            "The shortcut \"{label}\" didn't finish within {secs} s, so Dune Bot stopped waiting. It may be waiting for the user (a question or a choice from Shortcuts), or still be running: ask the user before trying again."
        )),
        Ran::Couldnt(why) => Err(why),
    }
}

/// The one shortcut with that name (any case). Refusals name no other shortcut.
fn pick<'a>(all: &'a [Shortcut], name: &str) -> Result<&'a Shortcut, String> {
    let found: Vec<&Shortcut> = all.iter().filter(|s| s.name.eq_ignore_ascii_case(name)).collect();
    match found.len() {
        0 => Err(format!("The user has no shortcut named \"{}\". list_shortcuts lists them; use the exact name.", one_line(name, 120))),
        1 => Ok(found[0]),
        _ => Err(format!(
            "More than one shortcut is named \"{}\", so Dune Bot can't tell which is meant. The user can rename one in Shortcuts.",
            one_line(name, 120)
        )),
    }
}

fn program() -> String {
    stand_in().unwrap_or_else(|| "/usr/bin/shortcuts".into())
}

/// One `shortcuts` command's output, or why not.
async fn shortcuts_cmd(args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(program());
    cmd.args(args).kill_on_drop(true);
    let out = match tokio::time::timeout(Duration::from_secs(20), cmd.output()).await {
        Err(_) => return Err("Shortcuts didn't answer within 20 s. Try again in a moment.".into()),
        Ok(Err(e)) => return Err(format!("Dune Bot couldn't run macOS's shortcuts command: {e}")),
        Ok(Ok(out)) => out,
    };
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let first = err.lines().find(|l| !l.trim().is_empty()).unwrap_or("it failed").trim();
        return Err(format!("Shortcuts: {}", first.chars().take(200).collect::<String>()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// "Name (UUID)" lines: (name, id). Lines that aren't are skipped.
fn parse_lines(text: &str) -> Vec<(String, String)> {
    text.lines()
        .filter_map(|l| {
            let l = l.trim_end();
            let open = l.rfind(" (")?;
            let id = l[open + 2..].strip_suffix(')')?;
            let uuid = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
            (uuid && open > 0).then(|| (l[..open].to_string(), id.to_string()))
        })
        .collect()
}

/// Every shortcut, with its folder: one list for all, then one per folder.
async fn all_shortcuts() -> Result<Vec<Shortcut>, String> {
    let mut all: Vec<Shortcut> =
        parse_lines(&shortcuts_cmd(&["list", "--show-identifiers"]).await?).into_iter().map(|(name, id)| Shortcut { name, id, folder: String::new() }).collect();
    let folders = parse_lines(&shortcuts_cmd(&["list", "--folders", "--show-identifiers"]).await?);
    for (folder, fid) in folders.into_iter().take(MAX_FOLDERS) {
        let Ok(text) = shortcuts_cmd(&["list", "--folder-name", &fid, "--show-identifiers"]).await else { continue };
        for (_, id) in parse_lines(&text) {
            if let Some(s) = all.iter_mut().find(|s| s.id == id) {
                s.folder = folder.clone();
            }
        }
    }
    Ok(all)
}

enum Ran {
    Done(String),
    Failed(String),
    TimedOut(u64),
    Couldnt(String),
}

fn wait_secs() -> u64 {
    std::env::var("DUNEBOT_SHORTCUTS_WAIT_SECS").ok().and_then(|s| s.parse().ok()).unwrap_or(120)
}

/// Runs a shortcut by id. Its input (text) goes in a file of its own, and its output comes back
/// as text through another; both are deleted after.
async fn run_by_id(id: &str, input: &str) -> Ran {
    let dir = std::env::temp_dir().join(format!("dunebot-shortcut-{}", crate::app::new_id()));
    if let Err(e) = std::fs::create_dir(&dir) {
        return Ran::Couldnt(format!("Dune Bot couldn't make a folder for the shortcut's input and output: {e}"));
    }
    let (inp, outp) = (dir.join("input.txt"), dir.join("output.txt"));
    let mut args: Vec<String> = vec!["run".into(), id.into()];
    if !input.trim().is_empty() {
        if let Err(e) = std::fs::write(&inp, input) {
            let _ = std::fs::remove_dir_all(&dir);
            return Ran::Couldnt(format!("Dune Bot couldn't hand the shortcut its input: {e}"));
        }
        args.extend(["--input-path".into(), inp.to_string_lossy().into_owned()]);
    }
    args.extend(["--output-path".into(), outp.to_string_lossy().into_owned(), "--output-type".into(), "public.plain-text".into()]);
    let mut cmd = Command::new(program());
    cmd.args(&args).kill_on_drop(true);
    let secs = wait_secs();
    let ran = match tokio::time::timeout(Duration::from_secs(secs), cmd.output()).await {
        Err(_) => Ran::TimedOut(secs),
        Ok(Err(e)) => Ran::Couldnt(format!("Dune Bot couldn't run macOS's shortcuts command: {e}")),
        Ok(Ok(out)) if out.status.success() => {
            let text = std::fs::read(&outp).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
            Ran::Done(text.chars().take(MAX_ANSWER).collect())
        }
        Ok(Ok(out)) => {
            let err = String::from_utf8_lossy(&out.stderr);
            Ran::Failed(err.lines().filter(|l| !l.trim().is_empty()).take(3).collect::<Vec<_>>().join("\n").chars().take(500).collect())
        }
    };
    let _ = std::fs::remove_dir_all(&dir);
    ran
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_lines_are_parsed() {
        let text = "Lights off (0A1B2C3D-0000-4000-8000-00000000000A)\nTimer (2 min) (0A1B2C3D-0000-4000-8000-00000000000B)\nnot a line\n(0A1B2C3D-0000-4000-8000-00000000000C)\n";
        assert_eq!(
            parse_lines(text),
            vec![
                ("Lights off".to_string(), "0A1B2C3D-0000-4000-8000-00000000000A".to_string()),
                ("Timer (2 min)".to_string(), "0A1B2C3D-0000-4000-8000-00000000000B".to_string()),
            ]
        );
    }

    #[test]
    fn a_name_picks_one_shortcut() {
        let s = |name: &str, id: &str| Shortcut { name: name.into(), id: id.into(), folder: String::new() };
        let all = vec![s("Lights off", "a"), s("Focus", "b"), s("focus", "c")];
        assert_eq!(pick(&all, "lights OFF").unwrap().id, "a");
        let none = pick(&all, "Lights").unwrap_err();
        assert!(none.contains("no shortcut named \"Lights\"") && !none.contains("Focus"), "{none}");
        assert!(pick(&all, "Focus").unwrap_err().contains("More than one"));
    }
}
