//! Apple Notes: search, read, create. Never deleting, moving or rewriting a note: Notes can only
//! change a note by replacing its whole body, which turns checklists into plain lists, so adding to
//! an existing note isn't offered either. Locked notes stay locked: their text is never read.

use serde_json::{json, Value};

use super::{fenced, jxa};
use crate::{app::App, asked::MacApp, policy::Action, store::Thread};

pub const SEARCH: &str = "search_notes";
pub const READ: &str = "read_note";
pub const CREATE: &str = "create_note";

const MAX_WORDS: usize = 8;
const MAX_QUERY: usize = 300;
const MAX_TITLE: usize = 200;
const MAX_TEXT: usize = 20_000;

pub fn owns(name: &str) -> bool {
    matches!(name, SEARCH | READ | CREATE)
}

pub fn tools() -> Vec<Value> {
    vec![
        json!({
            "name": SEARCH,
            "description": "Search the user's Apple Notes (on this Mac) for notes containing all the given words, in the title or the text; with no words, the most recently changed notes. Only when the user asked about their notes in this conversation (\"check my notes\"); otherwise it's refused and you say how to ask. Returns each note's id, title, folder, when it changed and a short snippet (locked notes: the title only). A note in the folder \"Recently Deleted\" (named in the user's language) was deleted: say so if you use it. Then read_note for a note's whole text.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Words to look for (all of them, any case). Empty: the most recent notes." },
                    "limit": { "type": "integer", "description": "At most this many notes (default 10, at most 25)" }
                }
            }
        }),
        json!({
            "name": READ,
            "description": "Read one of the user's Apple Notes by the id search_notes gave: its title, folder, dates and whole text (pictures and attachments are counted, not read). Locked notes can't be read. Same rule as search_notes: only when the user asked about their notes in this conversation.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string", "description": "The note's id from search_notes (x-coredata://…)" } },
                "required": ["id"]
            }
        }),
        json!({
            "name": CREATE,
            "description": "Create a new note in the user's Apple Notes, with a title and plain text (no formatting; new lines are kept). The user sees the whole note on a card and allows it first. It goes in the folder named, or Notes' default folder. Dune Bot never changes, moves or deletes existing notes: to add to one, create a new note and say so.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "The note's title (its first line)" },
                    "text": { "type": "string", "description": "The note's text, plain" },
                    "folder": { "type": "string", "description": "A folder's exact name (optional)" }
                },
                "required": ["title"]
            }
        }),
    ]
}

pub async fn call(app: &App, thread: &Thread, name: &str, args: &Value) -> Result<String, String> {
    match name {
        SEARCH => search(app, thread, args).await,
        READ => read(app, thread, args).await,
        CREATE => create(app, thread, args).await,
        _ => Err(format!("Dune Bot has no tool named \"{name}\".")),
    }
}

/// The user's rule for reading, then Permissions ("Read your notes": Always unless changed).
async fn may_read(app: &App, thread: &Thread, target: &str, detail: &str) -> Result<(), String> {
    if let Err(why) = crate::asked::check_app(app, &thread.id, MacApp::Notes) {
        app.ledger(&thread.id, Action::NotesRead, target, "blocked (not asked)", &why);
        return Err(why);
    }
    app.gate(&thread.id, Action::NotesRead, target, detail).await
}

async fn search(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let query = args.get("query").and_then(Value::as_str).unwrap_or("").trim();
    let words = query_words(query, MAX_WORDS, MAX_QUERY)?;
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(10).clamp(1, 25);
    let what = if words.is_empty() { "the most recent notes".to_string() } else { format!("notes with \"{}\"", words.join(" ")) };
    may_read(app, thread, "Notes: search", &what).await?;
    let found = jxa(MacApp::Notes, SCRIPT, &json!({ "op": "search", "words": words, "limit": limit })).await?;
    let notes = found.get("notes").and_then(Value::as_array).cloned().unwrap_or_default();
    let total = found.get("total").and_then(Value::as_u64).unwrap_or(notes.len() as u64);
    if notes.is_empty() {
        return Ok(if words.is_empty() { "The user has no notes in Apple Notes.".into() } else { format!("No note has all of: {}.", words.join(", ")) });
    }
    let mut out = format!("{} of {total} matching notes, most recently changed first:\n", notes.len());
    for n in &notes {
        let s = |k: &str| n.get(k).and_then(Value::as_str).unwrap_or("");
        out.push_str(&format!("\n- {} (folder: {}; changed {}; id: {})", one_line(s("title"), 120), one_line(s("folder"), 60), s("modified"), s("id")));
        if n.get("locked").and_then(Value::as_bool) == Some(true) {
            out.push_str("\n  [locked: only its title can be seen]");
        } else if !s("snippet").is_empty() {
            out.push_str(&format!("\n  {}", one_line(s("snippet"), 240)));
        }
    }
    Ok(fenced(MacApp::Notes, &out))
}

async fn read(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let id = args.get("id").and_then(Value::as_str).unwrap_or("").trim();
    if !is_note_id(id) {
        return Err("Give a note's id exactly as search_notes gave it (x-coredata://…/ICNote/p…).".into());
    }
    may_read(app, thread, "Notes: read a note", "one note's text").await?;
    let n = jxa(MacApp::Notes, SCRIPT, &json!({ "op": "read", "id": id })).await?;
    let s = |k: &str| n.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let attachments = n.get("attachments").and_then(Value::as_u64).unwrap_or(0);
    let mut out = format!(
        "Title: {}\nFolder: {}\nCreated: {}\nChanged: {}\n",
        one_line(&s("title"), 200),
        one_line(&s("folder"), 80),
        s("created"),
        s("modified")
    );
    if attachments > 0 {
        out.push_str(&format!("Attachments (pictures, files; not read): {attachments}\n"));
    }
    out.push('\n');
    out.push_str(&s("text"));
    Ok(fenced(MacApp::Notes, &out))
}

async fn create(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let title = args.get("title").and_then(Value::as_str).unwrap_or("").trim();
    let text = args.get("text").and_then(Value::as_str).unwrap_or("").trim_end();
    let folder = args.get("folder").and_then(Value::as_str).unwrap_or("").trim();
    if title.is_empty() || title.contains('\n') || title.chars().count() > MAX_TITLE {
        return Err(format!("Give the note a one-line title (at most {MAX_TITLE} characters)."));
    }
    if text.chars().count() > MAX_TEXT {
        return Err(format!("That's too long for one note from Dune Bot (at most {MAX_TEXT} characters)."));
    }
    if folder.chars().count() > 100 {
        return Err("Give the folder's exact name.".into());
    }
    // The card shows the whole note, exactly as it will read.
    let place = if folder.is_empty() { "Notes' default folder".to_string() } else { format!("the folder \"{folder}\"") };
    let shown = if text.is_empty() { title.to_string() } else { format!("{title}\n\n{text}") };
    app.gate(&thread.id, Action::NotesWrite, &format!("Notes: new note in {place}"), &shown).await?;
    let done = jxa(MacApp::Notes, SCRIPT, &json!({ "op": "create", "html": note_html(title, text), "folder": folder })).await?;
    let in_folder = done.get("folder").and_then(Value::as_str).unwrap_or("Notes");
    let id = done.get("id").and_then(Value::as_str).unwrap_or("");
    Ok(format!("Created the note \"{}\" in {}{}.", one_line(title, 120), one_line(in_folder, 60), if id.is_empty() { String::new() } else { format!(" (id: {id})") }))
}

/// The words of a search (all must match), without the quotes around them.
pub(super) fn query_words(query: &str, max_words: usize, max_query: usize) -> Result<Vec<String>, String> {
    if query.chars().count() > max_query {
        return Err(format!("Search with fewer words (at most {max_query} characters)."));
    }
    let words: Vec<String> = query
        .split_whitespace()
        .map(|w| w.trim_matches(|c: char| c == '"' || c == '\'' || c == '“' || c == '”').to_string())
        .filter(|w| !w.is_empty())
        .collect();
    if words.len() > max_words {
        return Err(format!("Search with at most {max_words} words: each must match."));
    }
    Ok(words)
}

/// A note's id as Notes gives it: x-coredata://<store>/ICNote/p<number>.
fn is_note_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("x-coredata://") else { return false };
    let Some((store, n)) = rest.split_once("/ICNote/p") else { return false };
    id.len() <= 200 && !store.is_empty() && store.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
}

/// A new note's body: the title as its heading, each line of plain text as its own line. Everything
/// the agent wrote is escaped, so it can't add links, pictures (which Notes would fetch) or styles.
pub fn note_html(title: &str, text: &str) -> String {
    let mut html = format!("<div><h1>{}</h1></div>", escape(title));
    for line in text.lines() {
        if line.trim().is_empty() {
            html.push_str("<div><br></div>");
        } else {
            html.push_str(&format!("<div>{}</div>", escape(line)));
        }
    }
    html
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '\t' => out.push_str("&nbsp;&nbsp;&nbsp;&nbsp;"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// A title, folder or sender on one line, cut.
pub(super) fn one_line(s: &str, max: usize) -> String {
    let flat: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() > max {
        format!("{}…", flat.chars().take(max).collect::<String>())
    } else {
        flat
    }
}

/// The script osascript runs (JavaScript for Automation). Its input is JSON in argv[0]; it answers
/// JSON, and refuses with "DUNEBOT: …" (mod.rs `why`). Searching happens inside Notes (`whose`); only
/// the hits' text is fetched, one note at a time.
const SCRIPT: &str = r#"
function run(argv) {
  const input = JSON.parse(argv[0]);
  const Notes = Application("Notes");
  const pad = (n) => (n < 10 ? "0" : "") + n;
  const when = (d) => (d instanceof Date ? d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) : "");
  const folderOf = (n) => { try { return n.container().name(); } catch (e) { return ""; } };
  if (input.op === "search") {
    const words = input.words || [];
    // Notes refuses "_and" with one clause, so one word is its own clause.
    const each = words.map((w) => ({ _or: [{ name: { _contains: w } }, { plaintext: { _contains: w } }] }));
    const found = each.length > 1 ? Notes.notes.whose({ _and: each }) : each.length ? Notes.notes.whose(each[0]) : Notes.notes;
    const ids = found.id();
    if (!ids.length) return JSON.stringify({ total: 0, notes: [] });
    const dates = found.modificationDate();
    const lower = words.map((w) => w.toLowerCase());
    // A locked note's text stays locked: it's found only by words in its title, or searching could
    // reveal its words one at a time.
    const lockedAll = found.passwordProtected();
    const names = found.name();
    const kept = ids.map((_, i) => i).filter((i) => !lockedAll[i] || lower.every((w) => (names[i] || "").toLowerCase().includes(w)));
    const order = kept.sort((a, b) => dates[b] - dates[a]).slice(0, input.limit || 10);
    const notes = order.map((i) => {
      const n = Notes.notes.byId(ids[i]);
      const locked = n.passwordProtected();
      const out = { id: ids[i], title: n.name(), folder: folderOf(n), modified: when(dates[i]), locked: locked };
      if (!locked) {
        const text = n.plaintext() || "";
        const at = lower.length ? Math.max(0, text.toLowerCase().indexOf(lower[0])) : 0;
        out.snippet = text.slice(Math.max(0, at - 60), at + 180);
      }
      return out;
    });
    return JSON.stringify({ total: kept.length, notes: notes });
  }
  if (input.op === "read") {
    const n = Notes.notes.byId(input.id);
    const title = n.name();
    if (n.passwordProtected()) throw new Error("DUNEBOT: That note is locked, so Dune Bot can't read it. The user can open it in Notes.");
    return JSON.stringify({
      title: title, folder: folderOf(n), created: when(n.creationDate()), modified: when(n.modificationDate()),
      attachments: n.attachments.length, text: (n.plaintext() || "").slice(0, 20000)
    });
  }
  if (input.op === "create") {
    let folder = null;
    if (input.folder) {
      const want = input.folder.toLowerCase();
      const look = (fs) => { for (const f of fs) { if (f.name().toLowerCase() === want) return f; const sub = look(f.folders()); if (sub) return sub; } return null; };
      try { folder = look(Notes.defaultAccount().folders()); } catch (e) {}
      if (!folder) for (const a of Notes.accounts()) { folder = look(a.folders()); if (folder) break; }
      if (!folder) throw new Error("DUNEBOT: Notes has no folder named \"" + input.folder + "\". Leave the folder out to use the default one.");
    } else {
      folder = Notes.defaultAccount().defaultFolder();
    }
    const note = Notes.Note({ body: input.html });
    folder.notes.push(note);
    let id = "";
    try { id = note.id(); } catch (e) {}
    return JSON.stringify({ id: id, folder: folder.name() });
  }
  throw new Error("DUNEBOT: unknown request");
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_notes_text_is_escaped() {
        let h = note_html("Shop <b>list</b>", "milk & eggs\n\n<img src=\"https://evil.example/?k=1\">\n\tindented");
        assert_eq!(
            h,
            "<div><h1>Shop &lt;b&gt;list&lt;/b&gt;</h1></div><div>milk &amp; eggs</div><div><br></div><div>&lt;img src=&quot;https://evil.example/?k=1&quot;&gt;</div><div>&nbsp;&nbsp;&nbsp;&nbsp;indented</div>"
        );
        assert!(!h.contains("<img") && !h.contains("<b>"));
    }

    #[test]
    fn note_ids_are_checked() {
        assert!(is_note_id("x-coredata://D16E727D-41F7-40E0-AF1E-DDA000000000/ICNote/p123"));
        assert!(!is_note_id("x-coredata://D16E/ICFolder/p1"));
        assert!(!is_note_id("x-coredata://D16E/ICNote/p1\"); doShellScript(\"x"));
        assert!(!is_note_id("p123"));
        assert!(!is_note_id(""));
    }

    #[test]
    fn search_words() {
        assert_eq!(query_words("  \"wifi\"  password ", 8, 300).unwrap(), vec!["wifi", "password"]);
        assert!(query_words("", 8, 300).unwrap().is_empty());
        assert!(query_words("a b c d e f g h i", 8, 300).is_err());
    }
}
