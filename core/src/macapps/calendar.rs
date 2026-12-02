//! Apple Calendar and Reminders: read events and reminders, add one. Through EventKit in the app
//! (native/src/calendar.rs; `App::calendar`), which holds macOS's permission ("Dunebot would like
//! to access your calendar"): no scripting, so each occurrence of a repeating event comes back on
//! its own. Read under the accounts' rule (asked.rs: only when the user's words in this chat name
//! their calendar or reminders); adding asks first, with the whole event or reminder on the card.
//! Never changing or deleting anything, and never inviting anyone (an event with attendees sends
//! invitations). What comes back is data, fenced: an invitation is text a stranger put there.

use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use serde_json::{Value, json};

use super::fenced;
use super::notes::{one_line, query_words};
use crate::{app::App, asked::MacApp, policy::Action, store::Thread};

pub const EVENTS: &str = "apple_calendar_events";
pub const CREATE_EVENT: &str = "apple_calendar_add_event";
pub const REMINDERS: &str = "list_reminders";
pub const CREATE_REMINDER: &str = "create_reminder";

/// The longest range one read covers.
const MAX_DAYS: i64 = 62;
const MAX_WORDS: usize = 8;
const MAX_QUERY: usize = 300;
const MAX_TITLE: usize = 200;
const MAX_PLACE: usize = 300;
const MAX_NOTES: usize = 4000;
/// What the app fetches at most for one read (the agent gets `limit` of them).
const FETCH_CAP: u32 = 2000;

pub fn owns(name: &str) -> bool {
    matches!(name, EVENTS | CREATE_EVENT | REMINDERS | CREATE_REMINDER)
}

const BOTH_CALENDARS: &str = "Apple Calendar often already shows the user's Google, iCloud and work calendars: if you also have a Google Calendar connector, use one of them for a question, not both (or you'll count events twice), and never add the same event to both.";

pub fn tools() -> Vec<Value> {
    vec![
        json!({
            "name": EVENTS,
            "description": format!("The events in the user's Apple Calendar (on this Mac: every calendar it shows) from one date or time to another, soonest first; each occurrence of a repeating event on its own. Only when the user asked about their calendar, meetings or schedule in this conversation (\"what's on my calendar tomorrow?\"), or a schedule they set up names it; otherwise it's refused and you say how to ask. Its answer starts with the date and time now: work out \"today\", \"tomorrow\" and \"next week\" from that. Returns each event's time, title, calendar, place, notes and whether it repeats, and the calendars there are. {BOTH_CALENDARS}"),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "from": { "type": "string", "description": "The first day, YYYY-MM-DD, or a time, YYYY-MM-DDTHH:MM (local). Default: today." },
                    "to": { "type": "string", "description": format!("The last day, YYYY-MM-DD (included), or a time, YYYY-MM-DDTHH:MM (local). Default: the same day as `from`. At most {MAX_DAYS} days after `from`.") },
                    "query": { "type": "string", "description": "Only events with all these words in the title, place or notes (any case). Optional." },
                    "limit": { "type": "integer", "description": "At most this many events (default 30, at most 100)" }
                }
            }
        }),
        json!({
            "name": CREATE_EVENT,
            "description": format!("Add an event to the user's Apple Calendar. The user sees the whole event on a card and allows it first. Nobody is invited (Dune Bot never sends invitations): to meet with someone, add it for the user and say they can invite people in Calendar. It goes in the calendar named, or the user's default calendar. Dune Bot never changes or deletes events. {BOTH_CALENDARS}"),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "What it is" },
                    "start": { "type": "string", "description": "YYYY-MM-DDTHH:MM (local), or YYYY-MM-DD for an all-day event" },
                    "end": { "type": "string", "description": "YYYY-MM-DDTHH:MM (default: an hour after the start); for an all-day event, the last day, YYYY-MM-DD (default: the start day)" },
                    "calendar": { "type": "string", "description": "A calendar's exact name (optional; apple_calendar_events lists them)" },
                    "location": { "type": "string", "description": "Where (optional)" },
                    "notes": { "type": "string", "description": "Notes, plain text (optional)" }
                },
                "required": ["title", "start"]
            }
        }),
        json!({
            "name": REMINDERS,
            "description": "The user's Apple Reminders (on this Mac): those not done yet, due soonest first (no due date last); or, with completed, those done in the last 30 days. Only when the user asked about their reminders or to-dos in this conversation (\"what's on my to-do list?\"), or a schedule they set up names them; otherwise it's refused and you say how to ask. Its answer starts with the date and time now. Returns each reminder's title, list, due date, priority and notes, and the lists there are. Not Dune Bot's own quick reminders (list_quick_reminders lists those).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "list": { "type": "string", "description": "Only this list (its exact name). Optional." },
                    "query": { "type": "string", "description": "Only reminders with all these words in the title or notes. Optional." },
                    "completed": { "type": "boolean", "description": "Those done in the last 30 days instead (default false)" },
                    "limit": { "type": "integer", "description": "At most this many (default 30, at most 100)" }
                }
            }
        }),
        json!({
            "name": CREATE_REMINDER,
            "description": "Add a reminder to the user's Apple Reminders. The user sees it on a card and allows it first. With a due time it also alerts the user then. It goes in the list named, or the user's default list. Dune Bot never changes, completes or deletes reminders. Only when the user names the Reminders app or one of its lists (\"add it to Reminders\", \"on my Groceries list\"); for \"remind me in 20 minutes\" or \"at 5 pm tell me to…\", use set_quick_reminder (Dune Bot's own notification) instead.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "What to do" },
                    "due": { "type": "string", "description": "YYYY-MM-DDTHH:MM (local; alerts then), or YYYY-MM-DD for a day with no time. Optional." },
                    "list": { "type": "string", "description": "A list's exact name (optional; list_reminders lists them)" },
                    "notes": { "type": "string", "description": "Notes, plain text (optional)" }
                },
                "required": ["title"]
            }
        }),
    ]
}

pub async fn call(app: &App, thread: &Thread, name: &str, args: &Value) -> Result<String, String> {
    match name {
        EVENTS => events(app, thread, args).await,
        CREATE_EVENT => create_event(app, thread, args).await,
        REMINDERS => reminders(app, thread, args).await,
        CREATE_REMINDER => create_reminder(app, thread, args).await,
        _ => Err(format!("Dune Bot has no tool named \"{name}\".")),
    }
}

// ---------- dates ----------

#[derive(Clone, Copy, Debug, PartialEq)]
enum When {
    Day(NaiveDate),
    At(NaiveDateTime),
}

/// "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM[:SS]" (a space for the T is fine), local time, no zone.
fn parse_when(s: &str, what: &str) -> Result<When, String> {
    let s = s.trim();
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return Ok(When::Day(d));
    }
    for f in ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(t) = NaiveDateTime::parse_from_str(s, f) {
            return Ok(When::At(t));
        }
    }
    Err(format!("Give {what} as YYYY-MM-DD or YYYY-MM-DDTHH:MM, in the user's local time (no time zone): \"{}\" isn't.", one_line(s, 40)))
}

fn local(t: NaiveDateTime) -> Result<DateTime<Local>, String> {
    Local.from_local_datetime(&t).earliest().ok_or_else(|| format!("{} doesn't exist here (the clocks change then).", t.format("%Y-%m-%d %H:%M")))
}

fn midnight(d: NaiveDate) -> Result<DateTime<Local>, String> {
    // A day whose midnight is skipped (a clock change at 00:00) starts at the first time it has.
    local(d.and_time(NaiveTime::MIN)).or_else(|_| local(d.and_hms_opt(1, 0, 0).unwrap_or_default()))
}

fn from_ms(ms: f64) -> DateTime<Local> {
    Local.timestamp_millis_opt(ms as i64).single().unwrap_or_else(Local::now)
}

/// "Now: Tuesday 1 December 2026, 17:05 (UTC+05:30)."
fn now_line(now: DateTime<Local>) -> String {
    format!("Now: {} (UTC{}).", now.format("%A %-d %B %Y, %H:%M"), now.format("%:z"))
}

/// "Tue 3 Dec", with the year when it isn't this year's.
fn day_label(t: DateTime<Local>, now: DateTime<Local>) -> String {
    if t.year() == now.year() { t.format("%a %-d %b").to_string() } else { t.format("%a %-d %b %Y").to_string() }
}

fn long_day(t: DateTime<Local>) -> String {
    t.format("%A %-d %B %Y").to_string()
}

// ---------- what the app says ----------

/// The app's answer, or what to tell the agent (and the user) when there's none.
async fn ask_app(app: &App, mac_app: MacApp, req: Value) -> Result<Value, String> {
    let answer = app.calendar(req).await?;
    let status = answer.get("status").and_then(Value::as_str).unwrap_or("error");
    let name = mac_app.label();
    let pane = if mac_app == MacApp::Reminders { "Reminders" } else { "Calendars" };
    match status {
        "ok" => Ok(answer),
        "denied" => Err(format!("macOS doesn't let Dune Bot use {name}. The user can allow it in System Settings → Privacy & Security → {pane} → Dunebot, then try again.")),
        "write-only" => Err(format!(
            "macOS lets Dune Bot add to {name} but not see it. The user can give it full access in System Settings → Privacy & Security → {pane} → Dunebot, then try again."
        )),
        "restricted" => Err(format!("This Mac doesn't let apps use {name} (a profile or Screen Time restricts it).")),
        "asking" | "not-determined" => Err(format!("macOS is asking the user whether Dune Bot may use {name}: ask them to click Allow, then try again.")),
        "unsupported" => Err(format!("Apple {name} is only on a Mac.")),
        _ => {
            let why = answer.get("error").and_then(Value::as_str).unwrap_or("it failed");
            Err(one_line(why, 300))
        }
    }
}

/// The user's rule for reading, then Permissions (Always unless changed).
async fn may_read(app: &App, thread: &Thread, mac_app: MacApp, action: Action, target: &str, detail: &str) -> Result<(), String> {
    if let Err(why) = crate::asked::check_app(app, &thread.id, mac_app) {
        app.ledger(&thread.id, action, target, "blocked (not asked)", &why);
        return Err(why);
    }
    app.gate(&thread.id, action, target, detail).await
}

fn has_all(words: &[String], fields: &[&str]) -> bool {
    let hay = fields.join("\n").to_lowercase();
    words.iter().all(|w| hay.contains(&w.to_lowercase()))
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

/// "Work (iCloud), Family (iCloud; read-only)".
fn calendar_names(list: &[Value]) -> String {
    list.iter()
        .map(|c| {
            let ro = if c.get("writable").and_then(Value::as_bool) == Some(false) { "; read-only" } else { "" };
            format!("{} ({}{ro})", one_line(s(c, "title"), 60), one_line(s(c, "account"), 60))
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// What the gate would refuse at once ("Never", or the phone's switch off), checked before anything
/// reaches the app: finding where an addition goes (`target`) comes before the card.
fn refused_at_once(app: &App, thread: &Thread, action: Action, card: &str) -> Result<(), String> {
    if app.mode(action) == crate::policy::Mode::Never {
        app.ledger(&thread.id, action, card, "blocked by settings", "");
        return Err(format!("\"{}\" is turned off in Dune Bot's settings, so this was not done.", action.label()));
    }
    let from_phone = crate::telegram::switch_for(action).filter(|_| crate::team::works_for(app, &thread.id) == crate::asked::Origin::Phone);
    if let Some(key) = from_phone {
        if !crate::telegram::switch_on(app, key) {
            app.ledger(&thread.id, action, card, "blocked (from your phone)", "");
            return Err(crate::telegram::refused(key).into());
        }
    }
    Ok(())
}

/// Where an addition goes, found before the card so the card names it: the calendar (or reminder
/// list) named, or the user's default. A name that isn't there, is shared by two, or is read-only is
/// refused before the user is asked, naming no other calendar: this runs before the read rule and
/// the card, so the agent learns the calendars only by reading them (apple_calendar_events,
/// list_reminders). Returns the card's words ("\"Work\" (iCloud)") and the name to send ("" for the
/// default). With add-only access macOS may list none: then the card says what the agent asked
/// for, and the app finds it when saving.
async fn target(app: &App, mac_app: MacApp, name: &str) -> Result<(String, String), String> {
    let reminders = mac_app == MacApp::Reminders;
    let what = if reminders { "reminder list" } else { "calendar" };
    let lists = if reminders { "list_reminders lists them" } else { "apple_calendar_events lists them" };
    let got = ask_app(app, mac_app, json!({ "op": if reminders { "lists" } else { "calendars" } })).await?;
    let all = got.get("calendars").and_then(Value::as_array).cloned().unwrap_or_default();
    let shown = |c: &Value| format!("\"{}\" ({})", one_line(s(c, "title"), 60), one_line(s(c, "account"), 60));
    if all.is_empty() {
        return Ok(if name.is_empty() { (format!("your default {what}"), String::new()) } else { (format!("\"{name}\""), name.to_string()) });
    }
    if name.is_empty() {
        return match all.iter().find(|c| c.get("default").and_then(Value::as_bool) == Some(true)) {
            Some(c) => Ok((shown(c), String::new())),
            None => Err(format!("There's no default {what}: name one ({lists}, when the user has asked about theirs).")),
        };
    }
    let lower = name.to_lowercase();
    let found: Vec<&Value> = all.iter().filter(|c| s(c, "title").to_lowercase() == lower).collect();
    let pick = match found.len() {
        0 => return Err(format!("There's no {what} named \"{name}\" ({lists}, when the user has asked about theirs). Or leave it out for their default.")),
        1 => found[0],
        _ => return Err(format!("More than one {what} is named \"{name}\", so Dune Bot can't tell which is meant. Ask the user, or leave it out for their default.")),
    };
    if pick.get("writable").and_then(Value::as_bool) == Some(false) {
        return Err(format!("The {what} \"{name}\" is read-only: nothing can be added to it. Leave it out for the user's default, or ask them which."));
    }
    Ok((shown(pick), s(pick, "title").to_string()))
}

// ---------- calendar_events ----------

async fn events(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let now = Local::now();
    let from_arg = args.get("from").and_then(Value::as_str).unwrap_or("").trim();
    let to_arg = args.get("to").and_then(Value::as_str).unwrap_or("").trim();
    let from = if from_arg.is_empty() { When::Day(now.date_naive()) } else { parse_when(from_arg, "from")? };
    let start = match from {
        When::Day(d) => midnight(d)?,
        When::At(t) => local(t)?,
    };
    let end = if to_arg.is_empty() {
        let day = match from {
            When::Day(d) => d,
            When::At(t) => t.date(),
        };
        midnight(day + Duration::days(1))?
    } else {
        match parse_when(to_arg, "to")? {
            When::Day(d) => midnight(d + Duration::days(1))?,
            When::At(t) => local(t)?,
        }
    };
    if end <= start {
        return Err("`to` must come after `from`.".into());
    }
    if end - start > Duration::days(MAX_DAYS) + Duration::hours(2) {
        return Err(format!("Read at most {MAX_DAYS} days at a time."));
    }
    let words = query_words(args.get("query").and_then(Value::as_str).unwrap_or(""), MAX_WORDS, MAX_QUERY)?;
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(30).clamp(1, 100) as usize;
    let span = format!("{} to {}", day_label(start, now), day_label(end - Duration::seconds(1), now));
    let what = if words.is_empty() { format!("events, {span}") } else { format!("events with \"{}\", {span}", words.join(" ")) };
    may_read(app, thread, MacApp::Calendar, Action::AppleCalendarRead, "Calendar: events", &what).await?;
    let got = ask_app(
        app,
        MacApp::Calendar,
        json!({ "op": "events", "fromMs": start.timestamp_millis(), "toMs": end.timestamp_millis(), "cap": FETCH_CAP }),
    )
    .await?;
    let all = got.get("events").and_then(Value::as_array).cloned().unwrap_or_default();
    let matching: Vec<&Value> = all.iter().filter(|e| has_all(&words, &[s(e, "title"), s(e, "location"), s(e, "notes")])).collect();
    let cals = got.get("calendars").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut out = format!("{}\n", now_line(now));
    if matching.is_empty() {
        out.push_str(&if words.is_empty() { format!("No events from {span}.") } else { format!("No events from {span} have all of: {}.", words.join(", ")) });
    } else {
        let more = got.get("total").and_then(Value::as_u64).unwrap_or(0) as usize > all.len();
        let total = if more { format!("{}+", matching.len()) } else { matching.len().to_string() };
        out.push_str(&format!("Events from {span} ({} of {total}), soonest first:\n", matching.len().min(limit)));
        for e in matching.iter().take(limit) {
            out.push_str(&event_lines(e, now));
        }
    }
    if !cals.is_empty() {
        out.push_str(&format!("\n\nCalendars: {}", calendar_names(&cals)));
    }
    Ok(fenced(MacApp::Calendar, &out))
}

/// One event, as the agent reads it.
fn event_lines(e: &Value, now: DateTime<Local>) -> String {
    let start = from_ms(e.get("start").and_then(Value::as_f64).unwrap_or(0.0));
    let end = from_ms(e.get("end").and_then(Value::as_f64).unwrap_or(0.0));
    let when = if e.get("allDay").and_then(Value::as_bool) == Some(true) {
        // EventKit ends an all-day event at the end of its last day.
        let last = if end > start { end - Duration::seconds(1) } else { start };
        if last.date_naive() > start.date_naive() { format!("{} – {} (all day)", day_label(start, now), day_label(last, now)) } else { format!("{} (all day)", day_label(start, now)) }
    } else if end.date_naive() == start.date_naive() {
        format!("{}, {}–{}", day_label(start, now), start.format("%H:%M"), end.format("%H:%M"))
    } else {
        format!("{} {} – {} {}", day_label(start, now), start.format("%H:%M"), day_label(end, now), end.format("%H:%M"))
    };
    let title = one_line(s(e, "title"), 150);
    let mut about = vec![format!("calendar: {}", one_line(s(e, "calendar"), 60))];
    if e.get("repeats").and_then(Value::as_bool) == Some(true) {
        about.push("repeats".into());
    }
    if e.get("canceled").and_then(Value::as_bool) == Some(true) {
        about.push("canceled".into());
    }
    let invited = e.get("invited").and_then(Value::as_u64).unwrap_or(0);
    if invited > 0 {
        about.push(format!("{invited} invited"));
    }
    let mut out = format!("\n- {when}: {} ({})", if title.is_empty() { "(no title)".into() } else { title }, about.join("; "));
    if !s(e, "location").is_empty() {
        out.push_str(&format!("\n  At: {}", one_line(s(e, "location"), 200)));
    }
    if !s(e, "url").is_empty() {
        out.push_str(&format!("\n  Link: {}", one_line(s(e, "url"), 200)));
    }
    if !s(e, "notes").trim().is_empty() {
        out.push_str(&format!("\n  Notes: {}", one_line(s(e, "notes"), 400)));
    }
    out
}

// ---------- create_event ----------

/// What `create_event`'s arguments mean: the times the app saves, and the card's lines.
#[derive(Debug, PartialEq)]
struct NewEvent {
    start_ms: i64,
    end_ms: i64,
    all_day: bool,
    /// "Thursday 3 December 2026, 15:00–16:00 (UTC+05:30)".
    when: String,
}

fn new_event(start: &str, end: &str) -> Result<NewEvent, String> {
    let zone = |t: DateTime<Local>| format!("UTC{}", t.format("%:z"));
    match parse_when(start, "start")? {
        When::Day(first) => {
            let last = if end.trim().is_empty() {
                first
            } else {
                match parse_when(end, "end")? {
                    When::Day(d) => d,
                    When::At(_) => return Err("An all-day event's end is a day, YYYY-MM-DD (its last day).".into()),
                }
            };
            if last < first {
                return Err("The end comes before the start.".into());
            }
            if (last - first).num_days() > 31 {
                return Err("An all-day event from Dune Bot lasts at most a month.".into());
            }
            let (a, b) = (midnight(first)?, midnight(last)?);
            let when = if last == first { format!("{}, all day", long_day(a)) } else { format!("{} to {}, all day", long_day(a), long_day(b)) };
            // EventKit ends an all-day event at the last second of its last day (a real save ending
            // at the next midnight read back a day short, 2026-12-01).
            let end = midnight(last + Duration::days(1))? - Duration::seconds(1);
            Ok(NewEvent { start_ms: a.timestamp_millis(), end_ms: end.timestamp_millis(), all_day: true, when })
        }
        When::At(t) => {
            let a = local(t)?;
            let b = if end.trim().is_empty() {
                a + Duration::hours(1)
            } else {
                match parse_when(end, "end")? {
                    When::At(u) => local(u)?,
                    When::Day(_) => return Err("A timed event's end is a time, YYYY-MM-DDTHH:MM.".into()),
                }
            };
            if b <= a {
                return Err("The end must come after the start.".into());
            }
            if b - a > Duration::days(14) {
                return Err("An event from Dune Bot lasts at most 14 days.".into());
            }
            let when = if a.date_naive() == b.date_naive() {
                format!("{}, {}–{} ({})", long_day(a), a.format("%H:%M"), b.format("%H:%M"), zone(a))
            } else {
                format!("{}, {} to {}, {} ({})", long_day(a), a.format("%H:%M"), long_day(b), b.format("%H:%M"), zone(a))
            };
            Ok(NewEvent { start_ms: a.timestamp_millis(), end_ms: b.timestamp_millis(), all_day: false, when })
        }
    }
}

/// A one-line field the agent gave (a title, a place, a calendar's name), checked.
fn field(args: &Value, k: &str, what: &str, max: usize, required: bool) -> Result<String, String> {
    let v = args.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
    if required && v.is_empty() {
        return Err(format!("Give the {what}."));
    }
    if v.contains('\n') || v.chars().count() > max || v.chars().any(|c| c.is_control()) {
        return Err(format!("Give the {what} on one line (at most {max} characters)."));
    }
    Ok(v)
}

fn notes_of(args: &Value) -> Result<String, String> {
    let v = args.get("notes").and_then(Value::as_str).unwrap_or("").trim_end().to_string();
    if v.chars().count() > MAX_NOTES {
        return Err(format!("Keep the notes shorter (at most {MAX_NOTES} characters)."));
    }
    Ok(v.chars().filter(|c| !c.is_control() || *c == '\n' || *c == '\t').collect())
}

async fn create_event(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let title = field(args, "title", "event's title", MAX_TITLE, true)?;
    let calendar = field(args, "calendar", "calendar's exact name", 100, false)?;
    let location = field(args, "location", "place", MAX_PLACE, false)?;
    let notes = notes_of(args)?;
    let ev = new_event(args.get("start").and_then(Value::as_str).unwrap_or(""), args.get("end").and_then(Value::as_str).unwrap_or(""))?;
    refused_at_once(app, thread, Action::AppleCalendarWrite, "Calendar: new event")?;
    let (place, calendar) = target(app, MacApp::Calendar, &calendar).await?;
    // The card shows the whole event, as it will be saved, and where.
    let mut shown = format!("{title}\n{}", ev.when);
    if !location.is_empty() {
        shown.push_str(&format!("\nAt: {location}"));
    }
    if !notes.is_empty() {
        shown.push_str(&format!("\n\n{notes}"));
    }
    shown.push_str("\n\nNo one is invited.");
    app.gate(&thread.id, Action::AppleCalendarWrite, &format!("Calendar: new event in {place}"), &shown).await?;
    let done = ask_app(
        app,
        MacApp::Calendar,
        json!({ "op": "create-event", "title": title, "startMs": ev.start_ms, "endMs": ev.end_ms, "allDay": ev.all_day, "calendar": calendar, "location": location, "notes": notes }),
    )
    .await?;
    Ok(format!(
        "Added \"{}\" to the calendar {} ({}): {}. No one was invited.",
        one_line(&title, 120),
        one_line(s(&done, "calendar"), 60),
        one_line(s(&done, "account"), 60),
        ev.when
    ))
}

// ---------- list_reminders ----------

async fn reminders(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let now = Local::now();
    let list = field(args, "list", "list's exact name", 100, false)?;
    let words = query_words(args.get("query").and_then(Value::as_str).unwrap_or(""), MAX_WORDS, MAX_QUERY)?;
    let done = args.get("completed").and_then(Value::as_bool).unwrap_or(false);
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(30).clamp(1, 100) as usize;
    let mut what = if done { "reminders done in the last 30 days".to_string() } else { "reminders not done yet".to_string() };
    if !list.is_empty() {
        what.push_str(&format!(" in \"{list}\""));
    }
    if !words.is_empty() {
        what.push_str(&format!(" with \"{}\"", words.join(" ")));
    }
    may_read(app, thread, MacApp::Reminders, Action::RemindersRead, "Reminders", &what).await?;
    let got = ask_app(app, MacApp::Reminders, json!({ "op": "reminders", "done": done, "cap": FETCH_CAP })).await?;
    let all = got.get("reminders").and_then(Value::as_array).cloned().unwrap_or_default();
    let lists = got.get("lists").and_then(Value::as_array).cloned().unwrap_or_default();
    if !list.is_empty() && !lists.iter().any(|l| s(l, "title").eq_ignore_ascii_case(&list) || s(l, "title").to_lowercase() == list.to_lowercase()) {
        return Err(format!("There's no reminder list named \"{list}\". The lists: {}.", calendar_names(&lists)));
    }
    let matching: Vec<&Value> = all
        .iter()
        .filter(|r| list.is_empty() || s(r, "list").to_lowercase() == list.to_lowercase())
        .filter(|r| has_all(&words, &[s(r, "title"), s(r, "notes")]))
        .collect();
    let mut out = format!("{}\n", now_line(now));
    if matching.is_empty() {
        out.push_str(&format!("No {what}."));
    } else {
        let order = if done { "" } else { ", due soonest first" };
        out.push_str(&format!("{} ({} of {}){order}:\n", capital(&what), matching.len().min(limit), matching.len()));
        for r in matching.iter().take(limit) {
            out.push_str(&reminder_lines(r, now));
        }
    }
    if !lists.is_empty() {
        out.push_str(&format!("\n\nLists: {}", calendar_names(&lists)));
    }
    Ok(fenced(MacApp::Reminders, &out))
}

fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

fn reminder_lines(r: &Value, now: DateTime<Local>) -> String {
    let mut about = vec![format!("list: {}", one_line(s(r, "list"), 60))];
    if let Some(due) = r.get("due").and_then(Value::as_f64) {
        let t = from_ms(due);
        let timed = r.get("dueTimed").and_then(Value::as_bool) == Some(true);
        about.push(if timed { format!("due {} {}", day_label(t, now), t.format("%H:%M")) } else { format!("due {}", day_label(t, now)) });
        let late = if timed { t < now } else { t.date_naive() < now.date_naive() };
        if late && r.get("done").and_then(Value::as_bool) != Some(true) {
            about.push("overdue".into());
        }
    }
    if !s(r, "priority").is_empty() {
        about.push(format!("{} priority", s(r, "priority")));
    }
    if let Some(at) = r.get("doneAt").and_then(Value::as_f64) {
        about.push(format!("done {}", day_label(from_ms(at), now)));
    }
    let title = one_line(s(r, "title"), 150);
    let mut out = format!("\n- {} ({})", if title.is_empty() { "(no title)".into() } else { title }, about.join("; "));
    if !s(r, "notes").trim().is_empty() {
        out.push_str(&format!("\n  Notes: {}", one_line(s(r, "notes"), 300)));
    }
    out
}

// ---------- create_reminder ----------

/// The due date the app saves ([y, m, d] or [y, m, d, h, min]) and the card's words for it.
fn due_of(due: &str) -> Result<(Vec<i64>, String), String> {
    if due.trim().is_empty() {
        return Ok((Vec::new(), "No due date.".into()));
    }
    match parse_when(due, "due")? {
        When::Day(d) => Ok((vec![d.year() as i64, d.month() as i64, d.day() as i64], format!("Due {}.", long_day(midnight(d)?)))),
        When::At(t) => {
            let at = local(t)?;
            let parts = vec![t.year() as i64, t.month() as i64, t.day() as i64, chrono::Timelike::hour(&t) as i64, chrono::Timelike::minute(&t) as i64];
            Ok((parts, format!("Due {} at {} (UTC{}), with an alert then.", long_day(at), at.format("%H:%M"), at.format("%:z"))))
        }
    }
}

async fn create_reminder(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let title = field(args, "title", "reminder's title", MAX_TITLE, true)?;
    let list = field(args, "list", "list's exact name", 100, false)?;
    let notes = notes_of(args)?;
    let (due, due_words) = due_of(args.get("due").and_then(Value::as_str).unwrap_or(""))?;
    refused_at_once(app, thread, Action::RemindersWrite, "Reminders: new reminder")?;
    let (place, list) = target(app, MacApp::Reminders, &list).await?;
    let mut shown = format!("{title}\n{due_words}");
    if !notes.is_empty() {
        shown.push_str(&format!("\n\n{notes}"));
    }
    app.gate(&thread.id, Action::RemindersWrite, &format!("Reminders: new reminder in {place}"), &shown).await?;
    let done = ask_app(app, MacApp::Reminders, json!({ "op": "create-reminder", "title": title, "list": list, "due": due, "notes": notes })).await?;
    Ok(format!("Added the reminder \"{}\" to the list {} ({}). {due_words}", one_line(&title, 120), one_line(s(&done, "list"), 60), one_line(s(&done, "account"), 60)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_local_days_or_times() {
        assert_eq!(parse_when("2026-12-03", "x"), Ok(When::Day(NaiveDate::from_ymd_opt(2026, 12, 3).unwrap())));
        assert!(matches!(parse_when("2026-12-03T15:30", "x"), Ok(When::At(_))));
        assert!(matches!(parse_when("2026-12-03 15:30:00", "x"), Ok(When::At(_))));
        assert!(parse_when("2026-12-03T15:30+05:30", "start").unwrap_err().contains("no time zone"));
        assert!(parse_when("tomorrow", "start").is_err());
    }

    #[test]
    fn new_events_default_to_an_hour_or_one_day() {
        let e = new_event("2026-12-03T15:00", "").unwrap();
        assert!(!e.all_day && e.end_ms - e.start_ms == 3_600_000, "{e:?}");
        assert!(e.when.starts_with("Thursday 3 December 2026, 15:00–16:00 (UTC"), "{}", e.when);
        let d = new_event("2026-12-03", "").unwrap();
        assert!(d.all_day && d.end_ms - d.start_ms == 86_399_000 && d.when == "Thursday 3 December 2026, all day", "{d:?}");
        let two = new_event("2026-12-03", "2026-12-04").unwrap();
        assert!(two.when.contains(" to Friday 4 December 2026, all day") && two.end_ms - two.start_ms == 2 * 86_400_000 - 1000, "{}", two.when);
        // As it reads back: the two days.
        let now = Local.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap();
        let e = json!({ "title": "Offsite", "start": two.start_ms as f64, "end": two.end_ms as f64, "allDay": true, "calendar": "Work" });
        assert_eq!(event_lines(&e, now), "\n- Thu 3 Dec – Fri 4 Dec (all day): Offsite (calendar: Work)");
        assert!(new_event("2026-12-03T15:00", "2026-12-03T14:00").unwrap_err().contains("after the start"));
        assert!(new_event("2026-12-03", "2026-12-03T14:00").is_err());
        assert!(new_event("2026-12-03T15:00", "2026-12-30T15:00").unwrap_err().contains("14 days"));
    }

    #[test]
    fn due_dates_alert_only_with_a_time() {
        assert_eq!(due_of("").unwrap().0, Vec::<i64>::new());
        let (d, words) = due_of("2026-12-03").unwrap();
        assert!(d == vec![2026, 12, 3] && words == "Due Thursday 3 December 2026.", "{words}");
        let (t, words) = due_of("2026-12-03T17:30").unwrap();
        assert!(t == vec![2026, 12, 3, 17, 30] && words.contains("at 17:30") && words.ends_with("with an alert then."), "{words}");
    }

    #[test]
    fn events_read_with_their_times() {
        let now = Local.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap();
        let at = |h, m| Local.with_ymd_and_hms(2026, 12, 3, h, m, 0).unwrap().timestamp_millis() as f64;
        let e = json!({ "title": "Standup", "start": at(10, 0), "end": at(10, 30), "allDay": false, "calendar": "Work", "repeats": true, "invited": 4, "location": "Room 4", "notes": "" });
        assert_eq!(event_lines(&e, now), "\n- Thu 3 Dec, 10:00–10:30: Standup (calendar: Work; repeats; 4 invited)\n  At: Room 4");
        let day = json!({ "title": "Holiday", "start": at(0, 0), "end": at(23, 59) + 59_000.0, "allDay": true, "calendar": "Home" });
        assert_eq!(event_lines(&day, now), "\n- Thu 3 Dec (all day): Holiday (calendar: Home)");
        assert!(now_line(now).starts_with("Now: Tuesday 1 December 2026, 09:00 (UTC"));
    }

    #[test]
    fn fields_stay_on_one_line() {
        assert!(field(&json!({ "title": "a\nb" }), "title", "title", 10, true).is_err());
        assert!(field(&json!({}), "title", "event's title", 10, true).unwrap_err().contains("event's title"));
        assert_eq!(field(&json!({ "calendar": " Work " }), "calendar", "c", 10, false).unwrap(), "Work");
    }
}
