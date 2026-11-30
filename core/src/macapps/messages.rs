//! Apple Messages (iMessage and texts on this Mac): search and read, never send. Messages has no
//! scripting for its history, so this reads Messages' own database (~/Library/Messages/chat.db),
//! opened read-only for each request and never copied. macOS keeps that file from any app without
//! Full Disk Access, which the user gives Dunebot in System Settings, and "Read your Messages" starts
//! off (Never). Read under the accounts' rule (asked.rs: only when the user names their own
//! messages in this chat), and never from the phone: one-time codes and bank alerts come by text.
//!
//! DUNEBOT_MESSAGES_DB: another database with Messages' tables (tests, on any system).

use std::collections::HashSet;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use chrono::TimeZone;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};

use super::fenced;
use super::notes::{one_line, query_words};
use crate::{app::App, asked::MacApp, policy::Action, store::Thread};

pub const SEARCH: &str = "search_messages";
pub const READ: &str = "read_messages";
/// Counts only (`status`), for checking the reader on a real Mac; not in `tools()`.
pub const STATUS: &str = "messages_status";

const MAX_WORDS: usize = 8;
const MAX_QUERY: usize = 300;
/// One message's text, at most, when read (characters).
const MAX_ONE: usize = 2_000;
/// Messages read on each side of the one asked for.
const AROUND: i64 = 10;
/// A search stops after this long over a very long history, and says how far it got.
const SEARCH_TIME: Duration = Duration::from_secs(10);
/// 2001-01-01 in Unix seconds: Messages counts time from there.
const APPLE_EPOCH: i64 = 978_307_200;

/// The test database, when set.
pub fn db_override() -> Option<PathBuf> {
    std::env::var("DUNEBOT_MESSAGES_DB").ok().filter(|s| !s.is_empty()).map(PathBuf::from)
}

fn db_path() -> Option<PathBuf> {
    db_override().or_else(|| crate::policy::home().map(|h| h.join("Library/Messages/chat.db")))
}

pub fn owns(name: &str) -> bool {
    matches!(name, SEARCH | READ | STATUS)
}

pub fn tools() -> Vec<Value> {
    vec![
        json!({
            "name": SEARCH,
            "description": "Search the user's Messages on this Mac (iMessage and texts, every conversation) for messages containing all the given words, in the text, the sender's number or address, or the conversation's name; with no words, the most recent messages. Only when the user asked about their own messages in this conversation (\"check my messages\", \"my texts\", \"in iMessage\"); otherwise it's refused and you say how to ask. Returns each message's id, when, who sent it (\"me\", or a number or address: contacts' names aren't available) and its conversation, with a snippet. Then read_messages for the conversation around one. Never repeat a one-time code, password or bank detail from a message unless the user asked for that very thing. Dune Bot can't send messages.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Words to look for (all of them, any case). Empty: the most recent messages." },
                    "limit": { "type": "integer", "description": "At most this many messages (default 10, at most 25)" }
                }
            }
        }),
        json!({
            "name": READ,
            "description": "Read the conversation around one of the user's messages, by the id search_messages gave: up to 10 messages before it and 10 after, oldest first, with who sent each and when (photos and files are noted, not opened). Same rule as search_messages.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "integer", "description": "The message's id from search_messages" } },
                "required": ["id"]
            }
        }),
    ]
}

pub async fn call(app: &App, thread: &Thread, name: &str, args: &Value) -> Result<String, String> {
    match name {
        SEARCH => search(app, thread, args).await,
        READ => read(app, thread, args).await,
        STATUS => {
            may_read(app, thread, "Messages: counts only", "how many messages, and whether their text reads").await?;
            Ok(tokio::task::spawn_blocking(status).await.map_err(|e| e.to_string())??.to_string())
        }
        _ => Err(format!("Dune Bot has no tool named \"{name}\".")),
    }
}

/// Permissions first when it's off (the agent can say so at once), then the user's rule, then
/// Permissions again (a card, under Ask).
async fn may_read(app: &App, thread: &Thread, target: &str, detail: &str) -> Result<(), String> {
    if app.mode(Action::MessagesRead) == crate::policy::Mode::Never {
        return app.gate(&thread.id, Action::MessagesRead, target, detail).await;
    }
    if let Err(why) = crate::asked::check_app(app, &thread.id, MacApp::Messages) {
        app.ledger(&thread.id, Action::MessagesRead, target, "blocked (not asked)", &why);
        return Err(why);
    }
    app.gate(&thread.id, Action::MessagesRead, target, detail).await
}

async fn search(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let query = args.get("query").and_then(Value::as_str).unwrap_or("").trim();
    let words = query_words(query, MAX_WORDS, MAX_QUERY)?;
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(10).clamp(1, 25) as usize;
    let what = if words.is_empty() { "the most recent messages".to_string() } else { format!("messages with \"{}\"", words.join(" ")) };
    may_read(app, thread, "Messages: search", &what).await?;
    let lower: Vec<String> = words.iter().map(|w| w.to_lowercase()).collect();
    let found = tokio::task::spawn_blocking(move || find(&lower, limit)).await.map_err(|e| e.to_string())??;
    if found.hits.is_empty() {
        let past = found.stopped.map(|n| format!(" (searched the {n} most recent; older ones weren't reached)")).unwrap_or_default();
        return Ok(if words.is_empty() { "The user has no messages in Messages on this Mac.".into() } else { format!("No message has all of: {}{past}.", words.join(", ")) });
    }
    let mut out = if words.is_empty() {
        format!("The {} most recent messages, newest first:\n", found.hits.len())
    } else {
        format!("{} of {} matching messages, newest first:\n", found.hits.len(), found.total)
    };
    if let Some(n) = found.stopped {
        out.push_str(&format!("(Searched the {n} most recent messages; older ones weren't reached in time.)\n"));
    }
    for m in &found.hits {
        out.push_str(&format!("\n- {} · from {} · in \"{}\" (id {})\n  {}", when(m.date), who(m), one_line(&m.chat_name, 80), m.id, shown(m, 300)));
    }
    Ok(fenced(MacApp::Messages, &out))
}

async fn read(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let Some(id) = args.get("id").and_then(Value::as_i64).filter(|i| *i > 0) else {
        return Err("Give a message's id exactly as search_messages gave it (a number).".into());
    };
    may_read(app, thread, "Messages: read a conversation", "the messages around one").await?;
    let (msgs, chat) = tokio::task::spawn_blocking(move || around(id)).await.map_err(|e| e.to_string())??;
    let mut out = format!("Conversation \"{}\" around message {id}, oldest first (→ marks it):\n", one_line(&chat, 80));
    for m in &msgs {
        let mark = if m.id == id { "→ " } else { "  " };
        out.push_str(&format!("\n{mark}{} · from {}: {}", when(m.date), who(m), shown(m, MAX_ONE)));
    }
    Ok(fenced(MacApp::Messages, &out))
}

/// A message as read from the database.
#[derive(Debug)]
struct Msg {
    id: i64,
    date: i64,
    mine: bool,
    who: String,
    chat_name: String,
    text: String,
    files: bool,
}

fn who(m: &Msg) -> String {
    if m.mine {
        "me".into()
    } else if m.who.is_empty() {
        "someone".into()
    } else {
        one_line(&m.who, 80)
    }
}

/// The text on one line, cut, with photos and files noted.
fn shown(m: &Msg, max: usize) -> String {
    let mut s = if m.text.is_empty() { String::new() } else { one_line(&m.text, max) };
    if m.files {
        s.push_str(if s.is_empty() { "[a photo or file, not opened]" } else { " [+ a photo or file, not opened]" });
    }
    s
}

/// A message's time, on this computer's clock. Nanoseconds since 2001 since macOS 10.13; seconds
/// before that.
fn when(raw: i64) -> String {
    let secs = if raw.abs() >= 100_000_000_000 { raw / 1_000_000_000 } else { raw };
    chrono::Local.timestamp_opt(secs + APPLE_EPOCH, 0).single().map(|t| t.format("%Y-%m-%d %H:%M").to_string()).unwrap_or_else(|| "unknown time".into())
}

const COLS: &str = "m.ROWID, m.text, m.attributedBody, m.date, m.is_from_me, IFNULL(h.id, ''), m.cache_has_attachments, \
    IFNULL(NULLIF(c.display_name, ''), IFNULL(c.chat_identifier, ''))";
const FROM: &str = "FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id \
    LEFT JOIN chat_message_join j ON j.message_id = m.ROWID LEFT JOIN chat c ON c.ROWID = j.chat_id";
/// Messages people wrote: not reactions ("Loved …", kept as messages of their own) or a group's
/// events (renamed, someone added).
const WRITTEN: &str = "IFNULL(m.associated_message_type, 0) = 0 AND IFNULL(m.item_type, 0) = 0";

fn row(r: &rusqlite::Row) -> rusqlite::Result<Msg> {
    let plain: Option<String> = r.get(1)?;
    let body: Option<Vec<u8>> = r.get(2)?;
    let text = plain.filter(|t| !t.trim().is_empty()).or_else(|| body.as_deref().and_then(body_text)).unwrap_or_default();
    Ok(Msg {
        id: r.get(0)?,
        date: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
        mine: r.get::<_, Option<i64>>(4)?.unwrap_or(0) != 0,
        who: r.get(5)?,
        files: r.get::<_, Option<i64>>(6)?.unwrap_or(0) != 0,
        chat_name: r.get(7)?,
        // U+FFFC marks where a photo or file sat in the text.
        text: text.replace('\u{FFFC}', "").trim().to_string(),
    })
}

struct Found {
    hits: Vec<Msg>,
    total: usize,
    /// Messages looked at, when the search ran out of time.
    stopped: Option<usize>,
    looked: usize,
}

fn find(words: &[String], limit: usize) -> Result<Found, String> {
    let conn = open()?;
    let mut st = conn.prepare(&find_sql()).map_err(unreadable)?;
    let mut rows = st.query([]).map_err(unreadable)?;
    let start = Instant::now();
    let (mut hits, mut total, mut seen, mut stopped) = (Vec::new(), 0, HashSet::new(), None);
    while let Some(r) = rows.next().map_err(unreadable)? {
        let m = row(r).map_err(unreadable)?;
        // A message in two conversations comes twice.
        if !seen.insert(m.id) {
            continue;
        }
        if m.text.is_empty() && !m.files {
            continue;
        }
        let hay = format!("{}\n{}\n{}", m.text, m.who, m.chat_name).to_lowercase();
        if words.iter().all(|w| hay.contains(w.as_str())) {
            total += 1;
            if hits.len() < limit {
                hits.push(m);
            } else if words.is_empty() {
                break;
            }
        }
        if start.elapsed() > SEARCH_TIME {
            stopped = Some(seen.len());
            break;
        }
    }
    hits.sort_by(|a: &Msg, b: &Msg| b.date.cmp(&a.date).then(b.id.cmp(&a.id)));
    Ok(Found { hits, total, stopped, looked: seen.len() })
}

/// Newest first by ROWID, the order Messages added them (near enough to time, and a walk of the
/// table rather than a sort of all of it first, so the time limit holds); hits are put in time
/// order after.
fn find_sql() -> String {
    format!("SELECT {COLS} {FROM} WHERE {WRITTEN} ORDER BY m.ROWID DESC")
}

/// The messages around one, in its conversation, and the conversation's name.
fn around(id: i64) -> Result<(Vec<Msg>, String), String> {
    let conn = open()?;
    let at: Option<(i64, i64)> = conn
        .query_row("SELECT j.chat_id, IFNULL(m.date, 0) FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID WHERE m.ROWID = ?1 LIMIT 1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()
        .map_err(unreadable)?;
    let Some((chat, date)) = at else {
        return Err("No message with that id. Search again for its id.".into());
    };
    // The window first, from ids and times alone (a sort of one conversation without its texts).
    let side = |cmp: &str, order: &str, n: i64| -> Result<Vec<i64>, String> {
        let sql = format!(
            "SELECT m.ROWID FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE j.chat_id = ?1 AND {WRITTEN} \
             AND (IFNULL(m.date, 0), m.ROWID) {cmp} (?2, ?3) ORDER BY IFNULL(m.date, 0) {order}, m.ROWID {order} LIMIT ?4"
        );
        let mut st = conn.prepare(&sql).map_err(unreadable)?;
        let rows = st.query_map(rusqlite::params![chat, date, id, n], |r| r.get(0)).map_err(unreadable)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(unreadable)
    };
    let mut ids = side("<=", "DESC", AROUND + 1)?;
    ids.reverse();
    ids.extend(side(">", "ASC", AROUND)?);
    let mut msgs = Vec::new();
    let mut st = conn.prepare(&format!("SELECT {COLS} {FROM} WHERE m.ROWID = ?1 AND j.chat_id = ?2")).map_err(unreadable)?;
    for i in ids {
        if let Some(m) = st.query_row(rusqlite::params![i, chat], row).optional().map_err(unreadable)? {
            msgs.push(m);
        }
    }
    let name: String = conn
        .query_row("SELECT IFNULL(NULLIF(display_name, ''), IFNULL(chat_identifier, '')) FROM chat WHERE ROWID = ?1", [chat], |r| r.get(0))
        .optional()
        .map_err(unreadable)?
        .unwrap_or_default();
    Ok((msgs, name))
}

const NO_ACCESS: &str = "macOS keeps Messages from Dune Bot until the user gives it Full Disk Access: System Settings → Privacy & Security → Full Disk Access → turn on Dunebot (add it with + if it's not listed), then quit and reopen Dune Bot. Tell the user; don't look for the messages another way.";

/// Messages' database, read-only, or why not. A file that's there but won't open means macOS is
/// keeping it (no Full Disk Access).
fn open() -> Result<Connection, String> {
    let path = db_path().ok_or("Dune Bot can't find the user's home folder.")?;
    if let Err(e) = std::fs::metadata(&path) {
        return Err(if e.kind() == std::io::ErrorKind::NotFound {
            "This Mac has no Messages history (Messages isn't set up on it).".into()
        } else {
            NO_ACCESS.into()
        });
    }
    let conn = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|_| NO_ACCESS.to_string())?;
    let _ = conn.busy_timeout(Duration::from_secs(5));
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(())).map_err(|e| {
        if matches!(e.sqlite_error_code(), Some(rusqlite::ErrorCode::CannotOpen | rusqlite::ErrorCode::PermissionDenied | rusqlite::ErrorCode::AuthorizationForStatementDenied)) {
            NO_ACCESS.to_string()
        } else {
            unreadable(e)
        }
    })?;
    Ok(conn)
}

fn unreadable(e: rusqlite::Error) -> String {
    format!("Messages' history couldn't be read ({}). Try again in a moment.", one_line(&e.to_string(), 160))
}

/// Counts only, for checking the reader on a real Mac: no text, no numbers or addresses. Where a
/// message has both Messages' plain text and the archived one, whether the decoder agrees.
pub fn status() -> Result<Value, String> {
    let start = Instant::now();
    let conn = open()?;
    let mut st = conn.prepare("SELECT m.text, m.attributedBody, IFNULL(m.date, 0) FROM message m").map_err(unreadable)?;
    let mut rows = st.query([]).map_err(unreadable)?;
    let (mut total, mut no_text, mut with_body, mut decoded, mut failed) = (0u64, 0u64, 0u64, 0u64, 0u64);
    let (mut agree, mut differ) = (0u64, 0u64);
    let tidy = |s: &str| s.replace('\u{FFFC}', "").trim().to_string();
    let (mut oldest, mut newest, mut seconds_dates) = (i64::MAX, i64::MIN, 0u64);
    while let Some(r) = rows.next().map_err(unreadable)? {
        total += 1;
        let plain: Option<String> = r.get(0).map_err(unreadable)?;
        let body: Option<Vec<u8>> = r.get(1).map_err(unreadable)?;
        let date: i64 = r.get(2).map_err(unreadable)?;
        let plain = plain.filter(|t| !t.is_empty());
        if plain.is_none() {
            no_text += 1;
        }
        if let Some(b) = body.filter(|b| !b.is_empty()) {
            with_body += 1;
            match body_text(&b) {
                Some(t) => {
                    decoded += 1;
                    if let Some(p) = &plain {
                        if tidy(p) == tidy(&t) {
                            agree += 1;
                        } else {
                            differ += 1;
                        }
                    }
                }
                None => failed += 1,
            }
        }
        if date != 0 {
            if date.abs() < 100_000_000_000 {
                seconds_dates += 1;
            }
            oldest = oldest.min(date);
            newest = newest.max(date);
        }
    }
    let year = |d: i64| if d == i64::MAX || d == i64::MIN { Value::Null } else { json!(when(d).get(..4)) };
    let count_ms = start.elapsed().as_millis() as u64;
    // The search's plan (table and index names only) and a search that matches nothing: the
    // longest one can take.
    let mut plan_st = conn.prepare(&format!("EXPLAIN QUERY PLAN {}", find_sql())).map_err(unreadable)?;
    let plan: Vec<String> = plan_st.query_map([], |r| r.get::<_, String>(3)).map_err(unreadable)?.collect::<Result<_, _>>().map_err(unreadable)?;
    drop(plan_st);
    drop(rows);
    drop(st);
    drop(conn);
    let t = Instant::now();
    let none = find(&["zq-no-such-word-xj".to_string()], 1)?;
    let scan_ms = t.elapsed().as_millis() as u64;
    let t = Instant::now();
    let latest = find(&[], 1)?.hits.first().map(|m| m.id);
    let around_ms = match latest {
        Some(id) => around(id).map(|_| t.elapsed().as_millis() as u64).ok(),
        None => None,
    };
    Ok(json!({
        "messages": total, "noTextColumn": no_text, "withBody": with_body, "decoded": decoded, "failed": failed,
        "agree": agree, "differ": differ, "secondsDates": seconds_dates, "oldestYear": year(oldest), "newestYear": year(newest),
        "countMs": count_ms, "searchSorts": plan.iter().any(|p| p.contains("TEMP B-TREE")), "plan": plan,
        "noMatchScanMs": scan_ms, "noMatchLooked": none.looked, "noMatchStopped": none.stopped.is_some(), "aroundMs": around_ms,
    }))
}

/// The text in a message's attributedBody, where Messages keeps it (often instead of `text`): an
/// NSAttributedString archived by NSArchiver (a "typedstream"). Its string is the first NSString
/// in it (the attributes' names come after): after the class name, 84 01 2B ("+": raw bytes), the
/// length (one byte under 0x80; 0x81 and two bytes; 0x82 and four; little-endian), then UTF-8.
pub fn body_text(blob: &[u8]) -> Option<String> {
    if !blob.starts_with(b"\x04\x0bstreamtyped") {
        return None;
    }
    let after = find_bytes(blob, b"NSString")? + b"NSString".len();
    let window = &blob[after..blob.len().min(after + 16)];
    let at = after + find_bytes(window, &[0x84, 0x01, 0x2b])? + 3;
    let (len, start) = match *blob.get(at)? {
        0x81 => (u16::from_le_bytes(blob.get(at + 1..at + 3)?.try_into().ok()?) as usize, at + 3),
        0x82 => (u32::from_le_bytes(blob.get(at + 1..at + 5)?.try_into().ok()?) as usize, at + 5),
        b if b < 0x80 => (b as usize, at + 1),
        _ => return None,
    };
    String::from_utf8(blob.get(start..start.checked_add(len)?)?.to_vec()).ok()
}

fn find_bytes(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// scripts/messages_fixture.json: made-up texts archived by macOS's own NSArchiver, both
    /// string classes (long runs of "x" compressed).
    fn fixture() -> Vec<(String, String, Vec<u8>)> {
        let items: Vec<Value> = serde_json::from_str(include_str!("../../../scripts/messages_fixture.json")).unwrap();
        let expand = |s: &str, unit: &str, tag: &str| -> String {
            let mut out = String::new();
            let mut rest = s;
            let open = format!("<{tag}*");
            while let Some(i) = rest.find(&open) {
                out.push_str(&rest[..i]);
                let end = rest[i..].find('>').unwrap() + i;
                let n: usize = rest[i + open.len()..end].parse().unwrap();
                out.push_str(&unit.repeat(n));
                rest = &rest[end + 1..];
            }
            out.push_str(rest);
            out
        };
        items
            .iter()
            .map(|it| {
                let text = expand(it["text"].as_str().unwrap(), "x", "x");
                let hex = expand(it["hex"].as_str().unwrap(), "78", "78");
                let bytes = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect();
                (it["class"].as_str().unwrap().to_string(), text, bytes)
            })
            .collect()
    }

    #[test]
    fn reads_the_text_apples_archiver_wrote() {
        let all = fixture();
        assert!(all.len() >= 40, "{}", all.len());
        let lengths: Vec<usize> = all.iter().map(|(_, t, _)| t.len()).collect();
        for n in [127, 128, 65535, 65536, 70000] {
            assert!(lengths.contains(&n), "a {n}-byte text is in the fixture");
        }
        for (class, text, blob) in &all {
            assert_eq!(body_text(blob).as_deref(), Some(text.as_str()), "{class}, {} bytes", text.len());
        }
        // Emoji, Hindi, the attachment mark: as written.
        assert!(all.iter().any(|(_, t, _)| t == "कल मिलते हैं") && all.iter().any(|(_, t, _)| t.contains('😀')) && all.iter().any(|(_, t, _)| t == "\u{FFFC}"));
    }

    #[test]
    fn a_broken_body_reads_as_nothing() {
        let (_, _, blob) = fixture().into_iter().find(|(_, t, _)| t == "Lunch at 1?").unwrap();
        assert_eq!(body_text(b"hello"), None);
        assert_eq!(body_text(&blob[..blob.len().min(60)]), None, "cut before the text");
        let at = find_bytes(&blob, b"Lunch").unwrap();
        assert_eq!(body_text(&blob[..at + 3]), None, "cut inside the text");
        let mut long = blob.clone();
        long[at - 1] = 0x7f; // a length past the end
        assert_eq!(body_text(&long), None);
    }

    #[test]
    fn times_in_either_unit() {
        // 2021-01-01 00:00 UTC, in seconds and in nanoseconds since 2001.
        let secs = 1_609_459_200 - APPLE_EPOCH;
        assert_eq!(when(secs), when(secs * 1_000_000_000));
        assert!(when(secs).starts_with("202"), "{}", when(secs));
    }
}
