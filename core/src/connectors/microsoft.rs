//! Microsoft 365 through Microsoft Graph: the user's Outlook mail and calendar, and OneDrive (read
//! only). Dune Bot's own tools, not Microsoft's MCP servers (vendor.rs says why). The rules are the
//! other accounts' (mod.rs): a read only when the user named the account in this chat; a draft or an
//! event only after its card, which shows it whole; what comes back is fenced as data.
//!
//! Never a send: there is no send call here (no `/send`, no `sendMail`), and Dune Bot never asks
//! Microsoft for Mail.Send. Never an invitation either: an event is added with nobody invited, and
//! an event with people invited isn't changed (Outlook would email them).
//!
//! Everything here is blocking: run it off the async threads. Each call takes the token it's given
//! and says `Fail::Unauthorized` when Graph refuses it (mod.rs renews it, or shows Reconnect).

use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use serde_json::{json, Value};

use super::{http, remote::Fail};
use crate::policy::Action;

/// Dune Bot's tools, by Dune Bot's own short name (the "vendor" name in mod.rs's `Tool`).
pub const SEARCH_MAIL: &str = "search_mail";
pub const READ_MAIL: &str = "read_mail";
pub const DRAFT: &str = "draft";
pub const CHANGE_DRAFT: &str = "change_draft";
pub const EVENTS: &str = "events";
pub const ADD_EVENT: &str = "add_event";
pub const CHANGE_EVENT: &str = "change_event";
pub const FILES: &str = "onedrive_search";
pub const READ_FILE: &str = "onedrive_read";

/// The ones that change something (each after its card).
#[cfg(test)]
pub const WRITES: [&str; 4] = [DRAFT, CHANGE_DRAFT, ADD_EVENT, CHANGE_EVENT];

/// The permission a change uses: mail or calendar. None for a read.
pub fn action_of(op: &str) -> Option<Action> {
    match op {
        DRAFT | CHANGE_DRAFT => Some(Action::OutlookMailWrite),
        ADD_EVENT | CHANGE_EVENT => Some(Action::OutlookCalendarWrite),
        _ => None,
    }
}

/// The name agents call for one of the tools.
pub fn exposed(op: &str) -> String {
    if op.starts_with("onedrive_") { op.to_string() } else { format!("outlook_{op}") }
}

/// Most messages, events or files one answer lists.
const MAX_LIST: u64 = 25;
/// The most a file can be for its text to be read (bytes).
const MAX_FILE: u64 = 2 << 20;
/// The longest text a draft's body or an event's notes may be.
const MAX_TEXT: usize = 20_000;
/// The furthest apart `from` and `to` may be for events.
const MAX_DAYS: i64 = 62;

/// Every tool: (Dune Bot's short name, description, input schema).
pub fn tools() -> Vec<(&'static str, String, Value)> {
    let times = "Times are the user's local time, YYYY-MM-DDTHH:MM, like the computer's clock.";
    vec![
        (
            SEARCH_MAIL,
            "Searches the user's Outlook mail (Microsoft 365: Outlook.com, Hotmail or a work or school account), newest first: each message's date, sender, subject, a short preview and its id. With no query, the newest in the folder.".into(),
            json!({ "type": "object", "properties": {
                "query": { "type": "string", "description": "Words to look for (Outlook's search: \"budget\", \"subject:invoice\", \"hasattachments:yes\"). Optional." },
                "from": { "type": "string", "description": "Only mail from this person (a name or an address). Optional." },
                "days": { "type": "integer", "minimum": 1, "maximum": 365, "description": "Only mail from the last this-many days. Optional." },
                "folder": { "type": "string", "enum": ["inbox", "sentitems", "drafts", "archive"], "description": "One folder (default: the inbox with no query, all mail with one)." },
                "limit": { "type": "integer", "minimum": 1, "maximum": MAX_LIST, "description": "At most this many (default 10)." }
            } }),
        ),
        (
            READ_MAIL,
            "Reads one Outlook message whole (its id from outlook_search_mail): sender, recipients, date, subject and its text.".into(),
            json!({ "type": "object", "properties": { "id": { "type": "string" } }, "required": ["id"] }),
        ),
        (
            DRAFT,
            "Saves a draft in the user's Outlook Drafts, for them to read and send themselves: a new message, or, with reply_to, a reply to a message (reply_all for everyone on it). The user sees the whole draft on a card and allows it first. Dune Bot never sends mail.".into(),
            json!({ "type": "object", "properties": {
                "to": { "type": "array", "items": { "type": "string" }, "description": "Email addresses (a new message only; a reply goes to the sender)." },
                "cc": { "type": "array", "items": { "type": "string" }, "description": "Email addresses to copy (optional)." },
                "subject": { "type": "string", "description": "A new message's subject (a reply keeps the message's)." },
                "body": { "type": "string", "description": "The text, plain. For a reply, only the new text: Outlook adds the message below it." },
                "reply_to": { "type": "string", "description": "The id of the message to reply to (optional)." },
                "reply_all": { "type": "boolean", "description": "Reply to everyone on the message (default false)." }
            }, "required": ["body"] }),
        ),
        (
            CHANGE_DRAFT,
            "Changes one of the user's Outlook drafts (only a draft: never a message that was sent or received). Give only what changes; a new body replaces the whole text. The user sees the change on a card first (who it goes to, and the new subject and whole new text; what isn't changed is said to stay as it is) and allows it. It stays a draft: Dune Bot never sends mail.".into(),
            json!({ "type": "object", "properties": {
                "id": { "type": "string", "description": "The draft's id (outlook_search_mail with folder drafts)." },
                "to": { "type": "array", "items": { "type": "string" } },
                "cc": { "type": "array", "items": { "type": "string" } },
                "subject": { "type": "string" },
                "body": { "type": "string", "description": "The whole new text, plain." }
            }, "required": ["id"] }),
        ),
        (
            EVENTS,
            format!("The events in the user's Outlook calendar from one time to another, soonest first; each occurrence of a repeating event on its own. Its answer starts with the date and time now: work out \"today\" and \"tomorrow\" from that. Returns each event's time, title, place, organizer, how many are invited, a short preview and its id. {times}"),
            json!({ "type": "object", "properties": {
                "from": { "type": "string", "description": "The first day, YYYY-MM-DD, or a time, YYYY-MM-DDTHH:MM. Default: now." },
                "to": { "type": "string", "description": format!("The last day, YYYY-MM-DD (included), or a time. Default: 7 days after `from`. At most {MAX_DAYS} days after it.") },
                "limit": { "type": "integer", "minimum": 1, "maximum": 100, "description": "At most this many (default 30)." }
            } }),
        ),
        (
            ADD_EVENT,
            format!("Adds an event to the user's Outlook calendar. The user sees the whole event on a card and allows it first. Nobody is invited (Outlook would email an invitation, and Dune Bot never sends mail): to meet with someone, add it for the user and say they can invite people in Outlook. Not all-day events: give a time. {times}"),
            json!({ "type": "object", "properties": {
                "title": { "type": "string" },
                "start": { "type": "string", "description": "YYYY-MM-DDTHH:MM" },
                "end": { "type": "string", "description": "YYYY-MM-DDTHH:MM (default: 30 minutes after the start)" },
                "location": { "type": "string", "description": "Where (optional)" },
                "notes": { "type": "string", "description": "Notes, plain text (optional)" }
            }, "required": ["title", "start"] }),
        ),
        (
            CHANGE_EVENT,
            format!("Changes one event in the user's Outlook calendar (its id from outlook_events): its title, time, place or notes. Give only what changes; a new start keeps the length unless an end is given. Only an event the user made with nobody invited: changing one with people invited would email them, so Dune Bot doesn't. The user sees the change on a card and allows it first. {times}"),
            json!({ "type": "object", "properties": {
                "id": { "type": "string" },
                "title": { "type": "string" },
                "start": { "type": "string", "description": "YYYY-MM-DDTHH:MM" },
                "end": { "type": "string", "description": "YYYY-MM-DDTHH:MM" },
                "location": { "type": "string" },
                "notes": { "type": "string", "description": "The whole new notes, plain text" }
            }, "required": ["id"] }),
        ),
        (
            FILES,
            "Searches the user's OneDrive for files and folders by name and content: each one's name, kind, size, when it changed, its folder and its id.".into(),
            json!({ "type": "object", "properties": {
                "query": { "type": "string", "description": "Words to look for" },
                "limit": { "type": "integer", "minimum": 1, "maximum": MAX_LIST, "description": "At most this many (default 10)." }
            }, "required": ["query"] }),
        ),
        (
            READ_FILE,
            "Reads one OneDrive item (its id from onedrive_search): a folder's list of files; a text file's text (plain text, Markdown, CSV, JSON, HTML and the like, up to 2 MB); an Excel workbook's sheets, on a work or school OneDrive only (Microsoft doesn't open workbooks on a personal one). Not yet the text inside Word, PowerPoint or PDF files: it says so, with the file's name and link. Read only: Dune Bot never changes OneDrive.".into(),
            json!({ "type": "object", "properties": { "id": { "type": "string" } }, "required": ["id"] }),
        ),
    ]
}

// ---------- Graph ----------

/// Graph with one token. `allow_http`: the stand-in Microsoft, on this computer.
pub struct Graph<'a> {
    pub base: &'a str,
    pub token: &'a str,
    pub allow_http: bool,
}

/// `path?k=v&…`, each value encoded (OData's `$` names left as they are).
fn query(path: &str, pairs: &[(&str, &str)]) -> String {
    let q: Vec<String> = pairs.iter().map(|(k, v)| format!("{k}={}", http::encode(v))).collect();
    if q.is_empty() { path.to_string() } else { format!("{path}?{}", q.join("&")) }
}

impl Graph<'_> {
    fn auth(&self) -> String {
        format!("Bearer {}", self.token)
    }

    fn answer(&self, a: Result<http::Answer, String>) -> Result<Value, Fail> {
        let a = a.map_err(|e| Fail::Other(http::redact(&e, &[self.token])))?;
        match a.status {
            200..=299 => Ok(if a.body.trim().is_empty() { json!({}) } else { a.json() }),
            401 => Err(Fail::Unauthorized),
            s => Err(Fail::Other(said(s, &a.json()))),
        }
    }

    pub fn get(&self, path: &str, prefer: Option<&str>) -> Result<Value, Fail> {
        let auth = self.auth();
        let mut h = vec![("authorization", auth.as_str()), ("accept", "application/json")];
        if let Some(p) = prefer {
            h.push(("prefer", p));
        }
        self.answer(http::get(&format!("{}{path}", self.base), &h, 8 << 20))
    }

    fn post(&self, path: &str, body: &Value) -> Result<Value, Fail> {
        let auth = self.auth();
        self.answer(http::post_json(&format!("{}{path}", self.base), body, &[("authorization", &auth), ("accept", "application/json")], 1 << 20, 30))
    }

    fn patch(&self, path: &str, body: &Value) -> Result<Value, Fail> {
        let auth = self.auth();
        self.answer(http::patch_json(&format!("{}{path}", self.base), body, &[("authorization", &auth), ("accept", "application/json")], 1 << 20, 30))
    }
}

/// What Graph's refusal says, in words (its code only: a message could carry anything).
fn said(status: u16, v: &Value) -> String {
    let code: String = v.pointer("/error/code").and_then(Value::as_str).unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '.').take(60).collect();
    let code = if code.is_empty() { String::new() } else { format!(", {code}") };
    match status {
        403 => format!("Microsoft refused (403{code}): this account doesn't let Dune Bot do that. A work or school account's admin may have to allow Dune Bot first."),
        404 => format!("Microsoft found no such item (404{code}): it may have been moved or deleted, or the id is wrong."),
        429 => "Microsoft says too many requests (429): try again in a minute.".into(),
        s => format!("Microsoft refused it ({s}{code})."),
    }
}

/// An id an agent gave (a message's, an event's, a file's), ready for a path.
fn id_of(args: &Value) -> Result<String, Fail> {
    id_in(args, "id")
}

fn id_in(args: &Value, k: &str) -> Result<String, Fail> {
    let id = args.get(k).and_then(Value::as_str).unwrap_or("").trim();
    if id.is_empty() || id.len() > 1024 || !id.chars().all(|c| c.is_ascii_graphic()) {
        return Err(Fail::Other("Give the id exactly as it was listed.".into()));
    }
    Ok(http::encode(id))
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// "1 message", "3 messages".
fn count(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// One line of text from outside, short.
fn one_line(t: &str, max: usize) -> String {
    let flat: String = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let flat: String = flat.chars().filter(|c| !c.is_control()).collect();
    if flat.chars().count() <= max { flat } else { format!("{}…", flat.chars().take(max).collect::<String>()) }
}

/// "Priya Shah <priya@contoso.com>".
fn person(v: &Value) -> String {
    let e = v.get("emailAddress").unwrap_or(v);
    let (name, addr) = (one_line(s(e, "name"), 80), one_line(s(e, "address"), 120));
    match (name.is_empty(), addr.is_empty()) {
        (true, true) => "someone".into(),
        (true, false) => addr,
        (false, true) => name,
        (false, false) if name.eq_ignore_ascii_case(&addr) => addr,
        (false, false) => format!("{name} <{addr}>"),
    }
}

fn address(v: &Value) -> String {
    s(v.get("emailAddress").unwrap_or(v), "address").trim().to_string()
}

fn people(list: Option<&Value>) -> Vec<Value> {
    list.and_then(Value::as_array).cloned().unwrap_or_default()
}

// ---------- times ----------

/// "Now: Tuesday 1 December 2026, 17:05 (UTC+05:30)."
fn now_line(now: DateTime<Local>) -> String {
    format!("Now: {} (UTC{}).", now.format("%A %-d %B %Y, %H:%M"), now.format("%:z"))
}

/// "Fri 5 Dec 2026, 15:00".
fn shown(t: DateTime<Local>) -> String {
    t.format("%a %-d %b %Y, %H:%M").to_string()
}

/// A time an agent gave: local YYYY-MM-DDTHH:MM[:SS] (or with an offset). `day_end`: a bare
/// YYYY-MM-DD means the end of that day, else its start. A bare day is refused when `day_ok` is false.
fn parse_time(raw: &str, what: &str, day_ok: bool, day_end: bool) -> Result<DateTime<Utc>, String> {
    let t = raw.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(t) {
        return Ok(d.with_timezone(&Utc));
    }
    for f in ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(n) = NaiveDateTime::parse_from_str(t, f) {
            return local(n);
        }
    }
    if let Ok(d) = NaiveDate::parse_from_str(t, "%Y-%m-%d") {
        if !day_ok {
            return Err(format!("Give {what} with a time, YYYY-MM-DDTHH:MM: Outlook all-day events aren't offered yet."));
        }
        let d = if day_end { d.succ_opt().unwrap_or(d) } else { d };
        return local(d.and_hms_opt(0, 0, 0).unwrap_or_default());
    }
    Err(format!("Give {what} as YYYY-MM-DDTHH:MM in the user's local time: \"{}\" isn't.", one_line(t, 40)))
}

fn local(n: NaiveDateTime) -> Result<DateTime<Utc>, String> {
    Local
        .from_local_datetime(&n)
        .earliest()
        .map(|t| t.with_timezone(&Utc))
        .ok_or_else(|| format!("{} doesn't exist here (the clocks change then).", n.format("%Y-%m-%d %H:%M")))
}

/// Graph's dateTimeTimeZone in UTC (asked for so) as local time.
fn graph_time(v: Option<&Value>) -> Option<DateTime<Local>> {
    let v = v?;
    let t = s(v, "dateTime");
    let n = NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%S%.f").or_else(|_| NaiveDateTime::parse_from_str(t, "%Y-%m-%dT%H:%M:%S")).ok()?;
    Some(Utc.from_utc_datetime(&n).with_timezone(&Local))
}

fn utc_time(t: DateTime<Utc>) -> Value {
    json!({ "dateTime": t.format("%Y-%m-%dT%H:%M:%S").to_string(), "timeZone": "UTC" })
}

/// "Fri 5 Dec 2026, 15:00 – 15:30" (the end's day too when it's another day).
fn span(a: DateTime<Local>, b: DateTime<Local>) -> String {
    if a.date_naive() == b.date_naive() { format!("{} – {}", shown(a), b.format("%H:%M")) } else { format!("{} – {}", shown(a), shown(b)) }
}

fn all_day_span(start: Option<&Value>, end: Option<&Value>) -> String {
    // An all-day event's dates are its own (midnight to midnight in its time zone), not the user's.
    let day = |v: Option<&Value>| v.map(|v| s(v, "dateTime").get(..10).unwrap_or("").to_string()).and_then(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok());
    match (day(start), day(end).and_then(|d| d.pred_opt())) {
        (Some(a), Some(b)) if b > a => format!("{} – {}, all day", a.format("%a %-d %b %Y"), b.format("%a %-d %b %Y")),
        (Some(a), _) => format!("{}, all day", a.format("%a %-d %b %Y")),
        _ => "all day".into(),
    }
}

// ---------- reads ----------

/// One of the reads, as text for the agent (mod.rs fences it).
pub fn read(g: &Graph, op: &str, args: &Value) -> Result<String, Fail> {
    match op {
        SEARCH_MAIL => search_mail(g, args),
        READ_MAIL => read_mail(g, args),
        EVENTS => events(g, args),
        FILES => files(g, args),
        READ_FILE => read_file(g, args),
        _ => Err(Fail::Other(format!("no such read ({op})"))),
    }
}

fn limit(args: &Value, default: u64, max: u64) -> String {
    args.get("limit").and_then(Value::as_u64).unwrap_or(default).clamp(1, max).to_string()
}

/// Words for Outlook's search: no quotes or backslashes of their own (the whole is quoted).
fn kql(t: &str) -> String {
    one_line(&t.replace(['"', '\\'], " "), 300)
}

fn search_mail(g: &Graph, args: &Value) -> Result<String, Fail> {
    let top = limit(args, 10, MAX_LIST);
    let words = kql(s(args, "query"));
    let from = kql(s(args, "from"));
    let days = args.get("days").and_then(Value::as_i64).filter(|d| (1..=365).contains(d));
    let since = days.map(|d| Utc::now() - Duration::days(d));
    let folder = match s(args, "folder") {
        "" => None,
        f @ ("inbox" | "sentitems" | "drafts" | "archive") => Some(f),
        _ => return Err(Fail::Other("folder is one of inbox, sentitems, drafts or archive.".into())),
    };
    let select = "id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,isDraft";
    let path = match folder {
        Some(f) => format!("/me/mailFolders/{f}/messages"),
        None if words.is_empty() && from.is_empty() => "/me/mailFolders/inbox/messages".into(),
        None => "/me/messages".into(),
    };
    let url = if words.is_empty() && from.is_empty() {
        let since_s = since.map(|t| t.format("%Y-%m-%dT%H:%M:%SZ").to_string());
        let filter = since_s.map(|t| format!("receivedDateTime ge {t}"));
        let mut pairs = vec![("$top", top.as_str()), ("$select", select), ("$orderby", "receivedDateTime desc")];
        if let Some(f) = filter.as_deref() {
            pairs.push(("$filter", f));
        }
        query(&path, &pairs)
    } else {
        // Outlook's search can't be combined with an order or a filter: the dates go in the search.
        let mut q = words.clone();
        if !from.is_empty() {
            q = format!("{q} from:{from}").trim().to_string();
        }
        if let Some(t) = since {
            q = format!("{q} received>={}", t.with_timezone(&Local).format("%Y-%m-%d"));
        }
        let search = format!("\"{q}\"");
        query(&path, &[("$search", search.as_str()), ("$top", top.as_str()), ("$select", select)])
    };
    let v = g.get(&url, None)?;
    let list = v.get("value").and_then(Value::as_array).cloned().unwrap_or_default();
    if list.is_empty() {
        return Ok("No messages match.".into());
    }
    let lines: Vec<String> = list
        .iter()
        .map(|m| {
            let when = DateTime::parse_from_rfc3339(s(m, "receivedDateTime")).map(|t| shown(t.with_timezone(&Local))).unwrap_or_else(|_| "?".into());
            let mut flags = Vec::new();
            if m.get("isRead") == Some(&json!(false)) {
                flags.push("unread");
            }
            if m.get("hasAttachments") == Some(&json!(true)) {
                flags.push("attachments");
            }
            if m.get("isDraft") == Some(&json!(true)) {
                flags.push("draft");
            }
            let flags = if flags.is_empty() { String::new() } else { format!(" [{}]", flags.join(", ")) };
            let subject = one_line(s(m, "subject"), 200);
            format!(
                "- {when} · from {} · {}{flags}\n  {}\n  id: {}",
                person(m.get("from").unwrap_or(&Value::Null)),
                if subject.is_empty() { "(no subject)".into() } else { subject },
                one_line(s(m, "bodyPreview"), 240),
                s(m, "id")
            )
        })
        .collect();
    Ok(format!("{}, newest first:\n{}", count(list.len(), "message", "messages"), lines.join("\n")))
}

fn read_mail(g: &Graph, args: &Value) -> Result<String, Fail> {
    let id = id_of(args)?;
    let select = "subject,from,replyTo,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments,isDraft";
    let m = g.get(&query(&format!("/me/messages/{id}"), &[("$select", select)]), Some("outlook.body-content-type=\"text\""))?;
    let list = |k: &str| people(m.get(k)).iter().map(person).collect::<Vec<_>>().join(", ");
    let when = DateTime::parse_from_rfc3339(s(&m, "receivedDateTime")).map(|t| shown(t.with_timezone(&Local))).unwrap_or_else(|_| "?".into());
    let mut head = vec![
        format!("From: {}", person(m.get("from").unwrap_or(&Value::Null))),
        format!("To: {}", list("toRecipients")),
    ];
    if !list("ccRecipients").is_empty() {
        head.push(format!("Cc: {}", list("ccRecipients")));
    }
    if !list("replyTo").is_empty() {
        head.push(format!("Reply-To: {}", list("replyTo")));
    }
    head.push(format!("Date: {when}"));
    head.push(format!("Subject: {}", one_line(s(&m, "subject"), 300)));
    if m.get("isDraft") == Some(&json!(true)) {
        head.push("(a draft, not sent)".into());
    }
    if m.get("hasAttachments") == Some(&json!(true)) {
        head.push("(it has attachments; Dune Bot doesn't open them)".into());
    }
    let body = m.pointer("/body/content").and_then(Value::as_str).unwrap_or("");
    Ok(format!("{}\n\n{}", head.join("\n"), body.trim()))
}

fn events(g: &Graph, args: &Value) -> Result<String, Fail> {
    let now = Local::now();
    let from = match s(args, "from") {
        "" => now.with_timezone(&Utc),
        t => parse_time(t, "from", true, false).map_err(Fail::Other)?,
    };
    let to = match s(args, "to") {
        "" => from + Duration::days(7),
        t => parse_time(t, "to", true, true).map_err(Fail::Other)?,
    };
    if to <= from {
        return Err(Fail::Other("`to` must be after `from`.".into()));
    }
    if to - from > Duration::days(MAX_DAYS) {
        return Err(Fail::Other(format!("At most {MAX_DAYS} days at once.")));
    }
    let top = limit(args, 30, 100);
    let (a, b) = (from.format("%Y-%m-%dT%H:%M:%SZ").to_string(), to.format("%Y-%m-%dT%H:%M:%SZ").to_string());
    let select = "id,subject,start,end,isAllDay,location,organizer,attendees,bodyPreview,isCancelled,isOrganizer";
    let url = query("/me/calendarView", &[("startDateTime", a.as_str()), ("endDateTime", b.as_str()), ("$orderby", "start/dateTime"), ("$top", top.as_str()), ("$select", select)]);
    let v = g.get(&url, Some("outlook.timezone=\"UTC\""))?;
    let list = v.get("value").and_then(Value::as_array).cloned().unwrap_or_default();
    let range = format!("{} to {}", shown(from.with_timezone(&Local)), shown(to.with_timezone(&Local)));
    if list.is_empty() {
        return Ok(format!("{}\nNo events from {range}.", now_line(now)));
    }
    let lines: Vec<String> = list
        .iter()
        .map(|e| {
            let when = if e.get("isAllDay") == Some(&json!(true)) {
                all_day_span(e.get("start"), e.get("end"))
            } else {
                match (graph_time(e.get("start")), graph_time(e.get("end"))) {
                    (Some(a), Some(b)) => span(a, b),
                    _ => "?".into(),
                }
            };
            let mut parts = vec![format!("- {when} · {}", one_line(s(e, "subject"), 200))];
            let place = one_line(e.pointer("/location/displayName").and_then(Value::as_str).unwrap_or(""), 120);
            if !place.is_empty() {
                parts.push(format!("at {place}"));
            }
            if e.get("isOrganizer") != Some(&json!(true)) {
                parts.push(format!("organizer {}", person(e.get("organizer").unwrap_or(&Value::Null))));
            }
            let invited = people(e.get("attendees")).len();
            if invited > 0 {
                parts.push(format!("{invited} invited"));
            }
            if e.get("isCancelled") == Some(&json!(true)) {
                parts.push("cancelled".into());
            }
            let preview = one_line(s(e, "bodyPreview"), 200);
            format!("{}{}\n  id: {}", parts.join(" · "), if preview.is_empty() { String::new() } else { format!("\n  {preview}") }, s(e, "id"))
        })
        .collect();
    Ok(format!("{}\n{} from {range}, soonest first:\n{}", now_line(now), count(list.len(), "event", "events"), lines.join("\n")))
}

fn size(n: u64) -> String {
    match n {
        0..1024 => format!("{n} bytes"),
        1024..1_048_576 => format!("{} KB", n / 1024),
        _ => format!("{:.1} MB", n as f64 / 1_048_576.0),
    }
}

fn kind_of(item: &Value) -> &'static str {
    if item.get("folder").is_some() {
        return "folder";
    }
    match extension(s(item, "name")).as_str() {
        "xlsx" | "xlsm" | "xls" | "csv" => "spreadsheet",
        "docx" | "doc" => "Word document",
        "pptx" | "ppt" => "PowerPoint",
        "pdf" => "PDF",
        e if TEXT.contains(&e) => "text",
        _ => "file",
    }
}

fn extension(name: &str) -> String {
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}

/// Files read as text.
const TEXT: &[&str] = &["txt", "md", "markdown", "csv", "tsv", "json", "xml", "html", "htm", "log", "yaml", "yml", "ini", "toml", "srt", "vtt"];

fn item_line(i: &Value) -> String {
    let changed = s(i, "lastModifiedDateTime").get(..10).unwrap_or("?").to_string();
    let folder = i.pointer("/parentReference/path").and_then(Value::as_str).map(|p| p.split_once(':').map(|(_, r)| r).unwrap_or(p)).unwrap_or("");
    let n = i.get("size").and_then(Value::as_u64).unwrap_or(0);
    let mut parts = vec![format!("- {}", one_line(s(i, "name"), 200)), kind_of(i).to_string()];
    if i.get("folder").is_none() {
        parts.push(size(n));
    }
    parts.push(format!("changed {changed}"));
    if !folder.is_empty() {
        parts.push(format!("in {}", one_line(&http::decode(folder), 160)));
    }
    format!("{}\n  id: {}", parts.join(" · "), s(i, "id"))
}

fn files(g: &Graph, args: &Value) -> Result<String, Fail> {
    let q = one_line(s(args, "query"), 200);
    if q.is_empty() {
        return Err(Fail::Other("Give words to look for.".into()));
    }
    let top = limit(args, 10, MAX_LIST);
    let path = format!("/me/drive/root/search(q='{}')", http::encode(&q.replace('\'', "''")));
    let v = g.get(&query(&path, &[("$top", top.as_str()), ("$select", "id,name,size,lastModifiedDateTime,file,folder,parentReference")]), None)?;
    let list = v.get("value").and_then(Value::as_array).cloned().unwrap_or_default();
    if list.is_empty() {
        return Ok("Nothing in OneDrive matches.".into());
    }
    Ok(format!("{} found in OneDrive:\n{}", list.len(), list.iter().map(item_line).collect::<Vec<_>>().join("\n")))
}

fn read_file(g: &Graph, args: &Value) -> Result<String, Fail> {
    let id = id_of(args)?;
    let item = g.get(&format!("/me/drive/items/{id}"), None)?;
    let name = one_line(s(&item, "name"), 200);
    if item.get("folder").is_some() {
        let v = g.get(&query(&format!("/me/drive/items/{id}/children"), &[("$top", "100"), ("$select", "id,name,size,lastModifiedDateTime,file,folder")]), None)?;
        let list = v.get("value").and_then(Value::as_array).cloned().unwrap_or_default();
        if list.is_empty() {
            return Ok(format!("The folder \"{name}\" is empty."));
        }
        return Ok(format!("The folder \"{name}\" holds {}:\n{}", list.len(), list.iter().map(item_line).collect::<Vec<_>>().join("\n")));
    }
    let n = item.get("size").and_then(Value::as_u64).unwrap_or(0);
    let ext = extension(&name);
    let mime = item.pointer("/file/mimeType").and_then(Value::as_str).unwrap_or("");
    let link = s(&item, "webUrl");
    let about = format!("\"{name}\" ({}, {})", kind_of(&item), size(n));
    if matches!(ext.as_str(), "xlsx" | "xlsm") {
        return Ok(workbook(g, &id, &about, link).unwrap_or_else(|why| why));
    }
    let text_like = TEXT.contains(&ext.as_str()) || mime.starts_with("text/") || mime == "application/json";
    if !text_like {
        return Ok(format!(
            "Dune Bot can't read the text inside {about} yet: only text files and, on a work or school OneDrive, Excel workbooks. The user can open it in OneDrive{}.",
            if link.is_empty() { String::new() } else { format!(": {link}") }
        ));
    }
    if n > MAX_FILE {
        return Ok(format!("{about} is larger than Dune Bot reads (2 MB)."));
    }
    // OneDrive's own short-lived download address: it needs no token, so none is sent to it.
    let url = item.get("@microsoft.graph.downloadUrl").and_then(Value::as_str).unwrap_or("");
    let secure = url.starts_with("https://") || (g.allow_http && url.starts_with("http://127.0.0.1:"));
    if !secure {
        return Err(Fail::Other(format!("OneDrive gave no download for {about}.")));
    }
    let a = http::get(url, &[], MAX_FILE + 1).map_err(|e| Fail::Other(format!("Its download failed: {}", http::redact(&e, &[g.token]))))?;
    if !(200..300).contains(&a.status) {
        return Err(Fail::Other(format!("Its download failed ({}).", a.status)));
    }
    Ok(format!("{about}:\n\n{}", a.body))
}

/// An Excel workbook's sheets, through Graph's workbook reads (work and school accounts only), or
/// what to tell the agent when Microsoft won't open it.
fn workbook(g: &Graph, id: &str, about: &str, link: &str) -> Result<String, String> {
    // The token was just taken for the item itself: a refusal here is about the workbook.
    let cant = |_: Fail| {
        format!(
            "Microsoft doesn't open {about} for Dune Bot: it reads workbooks only on a work or school OneDrive, not a personal one. The user can open it in OneDrive{}.",
            if link.is_empty() { String::new() } else { format!(": {link}") }
        )
    };
    let sheets = g.get(&query(&format!("/me/drive/items/{id}/workbook/worksheets"), &[("$select", "name,visibility")]), None).map_err(cant)?;
    let names: Vec<String> = sheets
        .get("value")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|w| s(w, "visibility").is_empty() || s(w, "visibility") == "Visible")
        .map(|w| s(w, "name").to_string())
        .filter(|n| !n.is_empty())
        .take(5)
        .collect();
    let mut out = vec![format!("{about}, {} sheet(s):", names.len())];
    for name in names {
        let path = format!("/me/drive/items/{id}/workbook/worksheets/{}/usedRange(valuesOnly=true)", http::encode(&name));
        let r = g.get(&query(&path, &[("$select", "address,values")]), None).map_err(cant)?;
        out.push(format!("\nSheet \"{}\" ({}):", one_line(&name, 80), one_line(s(&r, "address"), 40)));
        let rows = r.get("values").and_then(Value::as_array).cloned().unwrap_or_default();
        for row in rows.iter().take(200) {
            let cells: Vec<String> = row.as_array().into_iter().flatten().take(30).map(|c| match c {
                Value::String(t) => one_line(t, 80),
                Value::Null => String::new(),
                other => other.to_string(),
            }).collect();
            out.push(cells.join(" | "));
        }
        if rows.len() > 200 {
            out.push(format!("[… {} more rows]", rows.len() - 200));
        }
    }
    Ok(out.join("\n"))
}

// ---------- changes ----------

/// A change, worked out before its card: what the card shows (`target`, `detail`: the whole draft
/// or event) and what's sent once the user allows it.
pub struct Plan {
    pub action: Action,
    pub target: String,
    pub detail: String,
    method: Method,
    path: String,
    body: Value,
    done: String,
}

enum Method {
    Post,
    Patch,
}

/// Checks a change and works out its card. Looks things up first where the card needs them (a
/// reply's recipients, the draft or event being changed): reads, never a change. `me`: the account's
/// own address (left out of a reply to everyone).
pub fn plan(g: &Graph, op: &str, args: &Value, me: Option<&str>) -> Result<Plan, Fail> {
    match op {
        DRAFT if !s(args, "reply_to").is_empty() => plan_reply(g, args, me),
        DRAFT => plan_draft(args),
        CHANGE_DRAFT => plan_change_draft(g, args),
        ADD_EVENT => plan_event(args),
        CHANGE_EVENT => plan_change_event(g, args),
        _ => Err(Fail::Other(format!("no such change ({op})"))),
    }
}

/// Sends what the user allowed, and says what happened.
pub fn perform(g: &Graph, p: &Plan) -> Result<String, Fail> {
    let v = match p.method {
        Method::Post => g.post(&p.path, &p.body)?,
        Method::Patch => g.patch(&p.path, &p.body)?,
    };
    // A draft must still be a draft: Dune Bot never sends.
    if v.get("isDraft") == Some(&json!(false)) {
        return Err(Fail::Other("Outlook says that message isn't a draft.".into()));
    }
    Ok(format!("{} (id: {})", p.done, s(&v, "id")))
}

fn text_arg(args: &Value, k: &str, what: &str) -> Result<Option<String>, Fail> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(t)) => {
            let t: String = t.replace("\r\n", "\n").chars().filter(|c| !c.is_control() || *c == '\n' || *c == '\t').collect();
            if t.chars().count() > MAX_TEXT {
                return Err(Fail::Other(format!("The {what} is too long (at most {MAX_TEXT} characters).")));
            }
            Ok(Some(t))
        }
        Some(_) => Err(Fail::Other(format!("Give the {what} as text."))),
    }
}

fn line_arg(args: &Value, k: &str, what: &str, max: usize) -> Result<Option<String>, Fail> {
    Ok(text_arg(args, k, what)?.map(|t| one_line(&t, max)))
}

/// Email addresses an agent gave: plain addresses, at most 50 in all.
fn addresses(args: &Value, k: &str) -> Result<Option<Vec<String>>, Fail> {
    let Some(v) = args.get(k).filter(|v| !v.is_null()) else { return Ok(None) };
    let list: Vec<String> = match v {
        Value::Array(a) => a.iter().map(|x| x.as_str().unwrap_or("").trim().to_string()).collect(),
        Value::String(t) => t.split([',', ';']).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect(),
        _ => return Err(Fail::Other(format!("Give {k} as a list of email addresses."))),
    };
    for a in &list {
        if !is_address(a) {
            return Err(Fail::Other(format!("\"{}\" isn't an email address. Give plain addresses (name@example.com).", one_line(a, 60))));
        }
    }
    if list.len() > 50 {
        return Err(Fail::Other("At most 50 people on one draft.".into()));
    }
    Ok(Some(list))
}

/// A plain email address: one @, nothing either side of it that could be read as more.
fn is_address(a: &str) -> bool {
    a.len() <= 254
        && a.matches('@').count() == 1
        && !a.starts_with('@')
        && !a.ends_with('@')
        && a.chars().all(|c| !c.is_whitespace() && !c.is_control() && !"<>,;\"'()[]\\".contains(c))
}

fn recipients(list: &[String]) -> Value {
    json!(list.iter().map(|a| json!({ "emailAddress": { "address": a } })).collect::<Vec<_>>())
}

fn plan_draft(args: &Value) -> Result<Plan, Fail> {
    let to = addresses(args, "to")?.unwrap_or_default();
    let cc = addresses(args, "cc")?.unwrap_or_default();
    let subject = line_arg(args, "subject", "subject", 255)?.unwrap_or_default();
    let body = text_arg(args, "body", "body")?.unwrap_or_default();
    if to.is_empty() && cc.is_empty() {
        return Err(Fail::Other("Give who it's to (email addresses), or reply_to for a reply.".into()));
    }
    if to.len() + cc.len() > 50 {
        return Err(Fail::Other("At most 50 people on one draft.".into()));
    }
    let mut card = vec![format!("To: {}", to.join(", "))];
    if !cc.is_empty() {
        card.push(format!("Cc: {}", cc.join(", ")));
    }
    card.push(format!("Subject: {}", if subject.is_empty() { "(no subject)" } else { &subject }));
    card.push(String::new());
    card.push(body.clone());
    Ok(Plan {
        action: Action::OutlookMailWrite,
        target: "Outlook: save a draft (not sent)".into(),
        detail: card.join("\n").trim_end().to_string(),
        method: Method::Post,
        path: "/me/messages".into(),
        body: json!({ "subject": subject, "body": { "contentType": "Text", "content": body }, "toRecipients": recipients(&to), "ccRecipients": recipients(&cc) }),
        done: "Saved a draft in Outlook's Drafts, not sent: the user reads and sends it from Outlook".into(),
    })
}

fn plan_reply(g: &Graph, args: &Value, me: Option<&str>) -> Result<Plan, Fail> {
    let id = id_in(args, "reply_to")?;
    let body = text_arg(args, "body", "body")?.unwrap_or_default();
    if body.trim().is_empty() {
        return Err(Fail::Other("Give the reply's text.".into()));
    }
    let all = args.get("reply_all") == Some(&json!(true));
    // Who it goes to, from the message itself (its Reply-To, else its sender; for everyone, the
    // others on it too, never the user's own address). The card shows these, and the draft is made
    // with exactly these.
    let m = g.get(&query(&format!("/me/messages/{id}"), &[("$select", "subject,from,replyTo,toRecipients,ccRecipients")]), None)?;
    let me = me.unwrap_or("").to_ascii_lowercase();
    let mut to: Vec<String> = people(m.get("replyTo")).iter().map(address).filter(|a| !a.is_empty()).collect();
    if to.is_empty() {
        to.push(address(m.get("from").unwrap_or(&Value::Null)));
    }
    let mut cc: Vec<String> = Vec::new();
    if all {
        to.extend(people(m.get("toRecipients")).iter().map(address));
        cc.extend(people(m.get("ccRecipients")).iter().map(address));
    }
    let mut seen = std::collections::HashSet::new();
    // Only plain addresses (anything else in a message's headers is left out, not shown).
    let mut keep = |a: &String| is_address(a) && (a.to_ascii_lowercase() != me || me.is_empty()) && seen.insert(a.to_ascii_lowercase());
    let to: Vec<String> = to.into_iter().filter(|a| keep(a)).collect();
    let cc: Vec<String> = cc.into_iter().filter(|a| keep(a)).collect();
    if to.is_empty() && cc.is_empty() {
        return Err(Fail::Other("That message has nobody to reply to.".into()));
    }
    // The card (and so the activity log) holds what Dune Bot writes and who gets it, never the
    // message's own words: the subject is the message's, with "RE:".
    let mut card = vec![if all { "Reply to everyone on the message".to_string() } else { "Reply to the message".to_string() }, format!("To: {}", to.join(", "))];
    if !cc.is_empty() {
        card.push(format!("Cc: {}", cc.join(", ")));
    }
    card.push("Subject: RE: the message's subject".into());
    card.push(String::new());
    card.push(body.clone());
    Ok(Plan {
        action: Action::OutlookMailWrite,
        target: "Outlook: save a reply as a draft (not sent; Outlook adds the message below)".into(),
        detail: card.join("\n").trim_end().to_string(),
        method: Method::Post,
        path: format!("/me/messages/{id}/{}", if all { "createReplyAll" } else { "createReply" }),
        body: json!({ "comment": body, "message": { "toRecipients": recipients(&to), "ccRecipients": recipients(&cc) } }),
        done: "Saved the reply in Outlook's Drafts, not sent: the user reads and sends it from Outlook".into(),
    })
}

fn plan_change_draft(g: &Graph, args: &Value) -> Result<Plan, Fail> {
    let id = id_of(args)?;
    let to = addresses(args, "to")?;
    let cc = addresses(args, "cc")?;
    let subject = line_arg(args, "subject", "subject", 255)?;
    let body = text_arg(args, "body", "body")?;
    if to.is_none() && cc.is_none() && subject.is_none() && body.is_none() {
        return Err(Fail::Other("Give what changes: to, cc, subject or body.".into()));
    }
    let m = g.get(&query(&format!("/me/messages/{id}"), &[("$select", "isDraft,toRecipients,ccRecipients")]), None)?;
    if m.get("isDraft") != Some(&json!(true)) {
        return Err(Fail::Other("That message isn't a draft: Dune Bot changes only drafts, never mail that was sent or received.".into()));
    }
    let was = |k: &str| people(m.get(k)).iter().map(address).filter(|a| is_address(a)).collect::<Vec<_>>();
    let shown_to = to.clone().unwrap_or_else(|| was("toRecipients"));
    let shown_cc = cc.clone().unwrap_or_else(|| was("ccRecipients"));
    let mut card = vec![format!("To: {}", shown_to.join(", "))];
    if !shown_cc.is_empty() {
        card.push(format!("Cc: {}", shown_cc.join(", ")));
    }
    card.push(match &subject {
        Some(t) => format!("Subject: {t}"),
        None => "Subject: (stays as it is)".into(),
    });
    card.push(String::new());
    card.push(match &body {
        Some(b) => b.clone(),
        None => "(the text stays as it is)".into(),
    });
    let mut patch = serde_json::Map::new();
    if let Some(t) = &to {
        patch.insert("toRecipients".into(), recipients(t));
    }
    if let Some(c) = &cc {
        patch.insert("ccRecipients".into(), recipients(c));
    }
    if let Some(t) = &subject {
        patch.insert("subject".into(), json!(t));
    }
    if let Some(b) = &body {
        patch.insert("body".into(), json!({ "contentType": "Text", "content": b }));
    }
    Ok(Plan {
        action: Action::OutlookMailWrite,
        target: "Outlook: change a draft (it stays a draft, not sent)".into(),
        detail: card.join("\n").trim_end().to_string(),
        method: Method::Patch,
        path: format!("/me/messages/{id}"),
        body: Value::Object(patch),
        done: "Changed the draft in Outlook's Drafts; it's still not sent".into(),
    })
}

/// An event's card: what, when, where, notes.
fn event_card(title: &str, start: DateTime<Utc>, end: DateTime<Utc>, place: &str, notes: &str) -> Vec<String> {
    let mut card = vec![format!("Title: {title}"), format!("When: {} (this computer's time)", span(start.with_timezone(&Local), end.with_timezone(&Local)))];
    if !place.is_empty() {
        card.push(format!("Where: {place}"));
    }
    if !notes.trim().is_empty() {
        card.push(format!("Notes: {}", notes.trim()));
    }
    card
}

fn check_span(start: DateTime<Utc>, end: DateTime<Utc>) -> Result<(), Fail> {
    if end <= start {
        return Err(Fail::Other("The end must be after the start.".into()));
    }
    if end - start > Duration::days(14) {
        return Err(Fail::Other("At most 14 days long.".into()));
    }
    Ok(())
}

fn plan_event(args: &Value) -> Result<Plan, Fail> {
    let title = line_arg(args, "title", "title", 255)?.unwrap_or_default();
    if title.is_empty() {
        return Err(Fail::Other("Give the event's title.".into()));
    }
    let start = parse_time(s(args, "start"), "the start", false, false).map_err(Fail::Other)?;
    let end = match s(args, "end") {
        "" => start + Duration::minutes(30),
        t => parse_time(t, "the end", false, false).map_err(Fail::Other)?,
    };
    check_span(start, end)?;
    let place = line_arg(args, "location", "location", 255)?.unwrap_or_default();
    let notes = text_arg(args, "notes", "notes")?.unwrap_or_default();
    let mut card = event_card(&title, start, end, &place, &notes);
    card.push("Nobody is invited (Outlook would email them).".into());
    let mut body = json!({ "subject": title, "start": utc_time(start), "end": utc_time(end), "attendees": [], "isOnlineMeeting": false });
    if !place.is_empty() {
        body["location"] = json!({ "displayName": place });
    }
    if !notes.trim().is_empty() {
        body["body"] = json!({ "contentType": "Text", "content": notes });
    }
    Ok(Plan {
        action: Action::OutlookCalendarWrite,
        target: "Outlook calendar: new event (nobody invited)".into(),
        detail: card.join("\n"),
        method: Method::Post,
        path: "/me/events".into(),
        body,
        done: format!("Added \"{title}\" to the user's Outlook calendar, {}, with nobody invited", span(start.with_timezone(&Local), end.with_timezone(&Local))),
    })
}

fn plan_change_event(g: &Graph, args: &Value) -> Result<Plan, Fail> {
    let id = id_of(args)?;
    let title = line_arg(args, "title", "title", 255)?;
    let place = line_arg(args, "location", "location", 255)?;
    let notes = text_arg(args, "notes", "notes")?;
    let new_start = match s(args, "start") {
        "" => None,
        t => Some(parse_time(t, "the start", false, false).map_err(Fail::Other)?),
    };
    let new_end = match s(args, "end") {
        "" => None,
        t => Some(parse_time(t, "the end", false, false).map_err(Fail::Other)?),
    };
    if title.is_none() && place.is_none() && notes.is_none() && new_start.is_none() && new_end.is_none() {
        return Err(Fail::Other("Give what changes: title, start, end, location or notes.".into()));
    }
    let e = g.get(
        &query(&format!("/me/events/{id}"), &[("$select", "start,end,isAllDay,attendees,isOrganizer")]),
        Some("outlook.timezone=\"UTC\""),
    )?;
    let invited = people(e.get("attendees")).len();
    if invited > 0 {
        return Err(Fail::Other(format!(
            "That event has {} invited: changing it would email them, so Dune Bot doesn't. The user can change it in Outlook.",
            count(invited, "person", "people")
        )));
    }
    if e.get("isOrganizer") == Some(&json!(false)) {
        return Err(Fail::Other("Someone else made that event: only they can change it. The user can answer it in Outlook.".into()));
    }
    let all_day = e.get("isAllDay") == Some(&json!(true));
    let (was_start, was_end) = (graph_time(e.get("start")), graph_time(e.get("end")));
    let was_when = if all_day {
        all_day_span(e.get("start"), e.get("end"))
    } else {
        match (was_start, was_end) {
            (Some(a), Some(b)) => span(a, b),
            _ => "?".into(),
        }
    };
    // Which event by its time, not its title: the card (and so the activity log) holds only what
    // Dune Bot writes, never the calendar's own words.
    let mut card = vec![format!("The event at {was_when}"), String::new()];
    let mut patch = serde_json::Map::new();
    if let Some(t) = &title {
        if t.is_empty() {
            return Err(Fail::Other("A title can't be empty.".into()));
        }
        card.push(format!("New title: {t}"));
        patch.insert("subject".into(), json!(t));
    }
    if new_start.is_some() || new_end.is_some() {
        let length = match (was_start, was_end) {
            (Some(a), Some(b)) if !all_day && b > a => b - a,
            _ => Duration::minutes(30),
        };
        let start = new_start.or(was_start.filter(|_| !all_day).map(|t| t.with_timezone(&Utc))).ok_or_else(|| Fail::Other("Give a start time too (it's an all-day event).".into()))?;
        let end = new_end.unwrap_or(start + length);
        check_span(start, end)?;
        card.push(format!("New time: {} (this computer's time)", span(start.with_timezone(&Local), end.with_timezone(&Local))));
        patch.insert("start".into(), utc_time(start));
        patch.insert("end".into(), utc_time(end));
        patch.insert("isAllDay".into(), json!(false));
    }
    if let Some(p) = &place {
        card.push(format!("New place: {}", if p.is_empty() { "(none)" } else { p }));
        patch.insert("location".into(), json!({ "displayName": p }));
    }
    if let Some(n) = &notes {
        card.push(format!("New notes: {}", if n.trim().is_empty() { "(none)" } else { n.trim() }));
        patch.insert("body".into(), json!({ "contentType": "Text", "content": n }));
    }
    Ok(Plan {
        action: Action::OutlookCalendarWrite,
        target: "Outlook calendar: change an event (nobody is invited to it)".into(),
        detail: card.join("\n"),
        method: Method::Patch,
        path: format!("/me/events/{id}"),
        body: Value::Object(patch),
        done: "Changed the event in the user's Outlook calendar".into(),
    })
}

/// The account's name for the settings page: its address (or its name), from `/me`.
pub fn me(g: &Graph) -> Result<Option<String>, Fail> {
    let v = g.get(&query("/me", &[("$select", "displayName,mail,userPrincipalName")]), None)?;
    let pick = [s(&v, "mail"), s(&v, "userPrincipalName"), s(&v, "displayName")].into_iter().map(|t| one_line(t, 80)).find(|t| !t.is_empty());
    Ok(pick)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_permissions() {
        assert_eq!(exposed(SEARCH_MAIL), "outlook_search_mail");
        assert_eq!(exposed(FILES), "onedrive_search");
        assert_eq!(exposed(READ_FILE), "onedrive_read");
        for (op, _, _) in tools() {
            assert!(super::super::owns(&exposed(op)), "{op}");
            assert_eq!(action_of(op).is_some(), WRITES.contains(&op), "{op}");
        }
        assert_eq!(action_of(DRAFT), Some(Action::OutlookMailWrite));
        assert_eq!(action_of(CHANGE_EVENT), Some(Action::OutlookCalendarWrite));
        assert_eq!(action_of(FILES), None, "OneDrive is read only");
        // No tool sends anything.
        let all = json!(tools()).to_string().to_lowercase();
        assert!(!all.contains("\"send"), "a tool that sends");
    }

    #[test]
    fn times_are_local_and_go_out_in_utc() {
        let t = parse_time("2026-12-05T15:00", "the start", false, false).unwrap();
        assert_eq!(t.with_timezone(&Local).format("%Y-%m-%d %H:%M").to_string(), "2026-12-05 15:00");
        assert_eq!(utc_time(t)["timeZone"], "UTC");
        assert_eq!(parse_time("2026-12-05T15:00:00+05:30", "x", false, false).unwrap().format("%H:%M").to_string(), "09:30");
        assert!(parse_time("2026-12-05", "the start", false, false).unwrap_err().contains("all-day"));
        let end = parse_time("2026-12-05", "to", true, true).unwrap();
        assert_eq!(end.with_timezone(&Local).format("%Y-%m-%d %H:%M").to_string(), "2026-12-06 00:00");
        assert!(parse_time("next friday", "the start", false, false).is_err());
    }

    #[test]
    fn addresses_are_plain() {
        let ok = addresses(&json!({ "to": ["priya@contoso.com", " sam@outlook.com "] }), "to").unwrap().unwrap();
        assert_eq!(ok, vec!["priya@contoso.com", "sam@outlook.com"]);
        for bad in ["Priya <priya@contoso.com>", "no-at-sign", "a@b@c", "two words@x.com"] {
            assert!(addresses(&json!({ "to": [bad] }), "to").is_err(), "{bad}");
        }
        let many: Vec<String> = (0..51).map(|i| format!("p{i}@x.com")).collect();
        assert!(addresses(&json!({ "to": many }), "to").is_err());
    }

    #[test]
    fn a_new_draft_shows_whole_and_has_nobody_extra() {
        let body = "Thursday works.\n".repeat(200);
        let p = plan_draft(&json!({ "to": ["priya@contoso.com"], "subject": "Thursday", "body": body })).unwrap();
        assert!(p.detail.starts_with("To: priya@contoso.com\nSubject: Thursday\n\nThursday works."), "{}", p.detail);
        assert_eq!(p.detail.matches("Thursday works.").count(), 200, "the whole body");
        assert_eq!(p.path, "/me/messages");
        assert_eq!(p.action, Action::OutlookMailWrite);
        assert!(plan_draft(&json!({ "body": "hi" })).is_err(), "nobody to send to");
    }

    #[test]
    fn an_event_has_nobody_invited_and_no_all_day() {
        let p = plan_event(&json!({ "title": "Call with Sam", "start": "2026-12-05T15:00" })).unwrap();
        assert!(p.detail.contains("Title: Call with Sam\nWhen: Sat 5 Dec 2026, 15:00 – 15:30"), "{}", p.detail);
        assert!(p.detail.ends_with("Nobody is invited (Outlook would email them)."));
        assert_eq!(p.body["attendees"], json!([]));
        assert!(plan_event(&json!({ "title": "x", "start": "2026-12-05" })).is_err());
        assert!(plan_event(&json!({ "title": "x", "start": "2026-12-05T15:00", "end": "2026-12-05T14:00" })).is_err());
    }
}
