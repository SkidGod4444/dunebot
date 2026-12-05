//! Apple Calendar and Reminders through EventKit (macOS), for the core's calendar tools
//! (core/src/macapps/calendar.rs). This only fetches and saves: what may be read, when, and what
//! the user allowed are the core's. Access is asked on the main thread (`request`); the fetches and
//! saves run on a worker (the Task types in lib.rs), one at a time, on one long-lived store.
//!
//! Every answer is JSON text: {"error": "..."} or the result.

use std::sync::{Mutex, mpsc};
use std::time::Duration;

use block2::RcBlock;
use objc2::msg_send;
use objc2::rc::autoreleasepool;
use objc2::runtime::{AnyClass, AnyObject, Bool, MessageReceiver, Sel};
use objc2_foundation::NSString;
use serde_json::{Value, json};

#[link(name = "EventKit", kind = "framework")]
unsafe extern "C" {}

/// EKEntityType: 0 events, 1 reminders.
fn entity(kind: &str) -> Result<usize, String> {
    match kind {
        "events" => Ok(0),
        "reminders" => Ok(1),
        _ => Err(format!("no such kind: {kind}")),
    }
}

fn class(name: &std::ffi::CStr) -> Result<&'static AnyClass, String> {
    AnyClass::get(name).ok_or_else(|| "EventKit isn't available".to_string())
}

/// "not-determined" | "restricted" | "denied" | "full" | "write-only".
pub fn status(kind: &str) -> Result<String, String> {
    let e = entity(kind)?;
    let cls = class(c"EKEventStore")?;
    let s: isize = unsafe { msg_send![cls, authorizationStatusForEntityType: e] };
    Ok(match s {
        0 => "not-determined",
        1 => "restricted",
        2 => "denied",
        3 => "full",
        4 => "write-only",
        _ => "unknown",
    }
    .into())
}

/// The last access request's answer per kind ("granted", "declined", "error: …"), once.
static ANSWER: Mutex<[Option<String>; 2]> = Mutex::new([None, None]);

/// The store (an EKEventStore, kept for the app's life), behind the lock every use holds. 0: none
/// yet. `FRESH`: access was just granted, so the next use opens a new one (on macOS 13 a store
/// opened before the grant can stay empty).
static STORE: Mutex<usize> = Mutex::new(0);
static FRESH: Mutex<bool> = Mutex::new(false);

fn store(slot: &mut usize) -> Result<*mut AnyObject, String> {
    let fresh = std::mem::take(&mut *FRESH.lock().unwrap());
    if *slot == 0 || fresh {
        let cls = class(c"EKEventStore")?;
        let obj: *mut AnyObject = unsafe { msg_send![cls, new] };
        if obj.is_null() {
            return Err("macOS couldn't open the calendar store".into());
        }
        // The old one, if any, is kept (it may still be finishing a callback): once per grant.
        *slot = obj as usize;
    }
    Ok(*slot as *mut AnyObject)
}

/// Runs `f` with the store, one at a time, inside an autorelease pool (a worker thread has none).
fn with_store(f: impl FnOnce(*mut AnyObject) -> Result<Value, String>) -> String {
    let mut slot = STORE.lock().unwrap_or_else(|e| e.into_inner());
    let out = autoreleasepool(|_| store(&mut slot).and_then(f));
    match out {
        Ok(v) => v.to_string(),
        Err(e) => json!({ "error": e }).to_string(),
    }
}

/// Shows macOS's "allow access?" box (only the first time). macOS 14+: full access; macOS 13: the
/// older call. Doesn't wait: `answer` gives the result. Main thread.
pub fn request(kind: &str) -> Result<(), String> {
    let e = entity(kind)?;
    let mut slot = STORE.lock().unwrap_or_else(|e| e.into_inner());
    let st = store(&mut slot)?;
    let block = RcBlock::new(move |granted: Bool, error: *mut AnyObject| {
        let what = if !error.is_null() {
            let d: *mut NSString = unsafe { msg_send![error, localizedDescription] };
            format!("error: {}", text(d as *mut AnyObject))
        } else if granted.as_bool() {
            *FRESH.lock().unwrap() = true;
            "granted".into()
        } else {
            "declined".into()
        };
        ANSWER.lock().unwrap()[e] = Some(what);
    });
    let full = if e == 0 { Sel::register(c"requestFullAccessToEventsWithCompletion:") } else { Sel::register(c"requestFullAccessToRemindersWithCompletion:") };
    let has_full: Bool = unsafe { msg_send![st, respondsToSelector: full] };
    unsafe {
        if has_full.as_bool() {
            if e == 0 {
                let _: () = msg_send![st, requestFullAccessToEventsWithCompletion: &*block];
            } else {
                let _: () = msg_send![st, requestFullAccessToRemindersWithCompletion: &*block];
            }
        } else {
            let _: () = msg_send![st, requestAccessToEntityType: e, completion: &*block];
        }
    }
    Ok(())
}

pub fn answer(kind: &str) -> Option<String> {
    let e = entity(kind).ok()?;
    ANSWER.lock().unwrap()[e].take()
}

// ---------- small helpers over Objective-C objects ----------

fn text(s: *mut AnyObject) -> String {
    if s.is_null() { String::new() } else { unsafe { (*(s as *mut NSString)).to_string() } }
}

fn ns(s: &str) -> objc2::rc::Retained<NSString> {
    NSString::from_str(s)
}

/// `obj.sel` for a getter that returns an object (nil for a nil `obj`).
fn get(obj: *mut AnyObject, sel: &std::ffi::CStr) -> *mut AnyObject {
    if obj.is_null() {
        return std::ptr::null_mut();
    }
    unsafe { MessageReceiver::send_message(obj, Sel::register(sel), ()) }
}

fn string_of(obj: *mut AnyObject, sel: &std::ffi::CStr) -> String {
    text(get(obj, sel))
}

/// `obj.sel` for a getter that returns a BOOL (false for a nil `obj`).
fn flag(obj: *mut AnyObject, sel: &std::ffi::CStr) -> bool {
    if obj.is_null() {
        return false;
    }
    let b: Bool = unsafe { MessageReceiver::send_message(obj, Sel::register(sel), ()) };
    b.as_bool()
}

fn count(a: *mut AnyObject) -> usize {
    if a.is_null() { 0 } else { unsafe { msg_send![a, count] } }
}

fn at(a: *mut AnyObject, i: usize) -> *mut AnyObject {
    unsafe { msg_send![a, objectAtIndex: i] }
}

fn ms_of(date: *mut AnyObject) -> Option<f64> {
    if date.is_null() {
        return None;
    }
    let s: f64 = unsafe { msg_send![date, timeIntervalSince1970] };
    Some((s * 1000.0).round())
}

/// The Gregorian calendar (+1 retained; release it). The agent's dates are ISO's, and so are the
/// numbers Reminders stores: never the calendar the user picked in System Settings (on a Mac set to
/// the Buddhist calendar, 2026 is the year 1483 AD; the Japanese one counts from the era).
fn gregorian() -> *mut AnyObject {
    let Some(cls) = AnyClass::get(c"NSCalendar") else { return std::ptr::null_mut() };
    unsafe {
        let alloc: *mut AnyObject = msg_send![cls, alloc];
        msg_send![alloc, initWithCalendarIdentifier: &*ns("gregorian")]
    }
}

/// A reminder's due components as a moment: in the calendar they name, else Gregorian.
fn due_date(comps: *mut AnyObject) -> *mut AnyObject {
    let own: *mut AnyObject = unsafe { msg_send![comps, calendar] };
    if !own.is_null() {
        return unsafe { msg_send![own, dateFromComponents: comps] };
    }
    let g = gregorian();
    if g.is_null() {
        return std::ptr::null_mut();
    }
    let d: *mut AnyObject = unsafe { msg_send![g, dateFromComponents: comps] };
    let _: () = unsafe { msg_send![g, release] };
    d
}

fn date(ms: f64) -> Result<*mut AnyObject, String> {
    let cls = AnyClass::get(c"NSDate").ok_or("no NSDate")?;
    Ok(unsafe { msg_send![cls, dateWithTimeIntervalSince1970: ms / 1000.0] })
}

/// A calendar or reminder list: its title, account ("iCloud", a Google address, "On My Mac"), and
/// whether things can be added to it.
fn calendar_info(cal: *mut AnyObject) -> Value {
    let source = get(cal, c"source");
    json!({
        "title": string_of(cal, c"title"),
        "account": string_of(source, c"title"),
        "writable": flag(cal, c"allowsContentModifications"),
    })
}

fn calendars(st: *mut AnyObject, e: usize) -> Vec<*mut AnyObject> {
    let all: *mut AnyObject = unsafe { msg_send![st, calendarsForEntityType: e] };
    (0..count(all)).map(|i| at(all, i)).collect()
}

/// The calendar (or list) things are added to: the one named (exact title, any case; refused when
/// it's read-only or two share the name), or the user's default.
fn target_calendar(st: *mut AnyObject, e: usize, name: &str) -> Result<*mut AnyObject, String> {
    let what = if e == 0 { "calendar" } else { "reminder list" };
    let cal = if name.is_empty() {
        let c: *mut AnyObject = if e == 0 { unsafe { msg_send![st, defaultCalendarForNewEvents] } } else { unsafe { msg_send![st, defaultCalendarForNewReminders] } };
        if c.is_null() {
            return Err(format!("There's no default {what}: name one."));
        }
        c
    } else {
        let lower = name.to_lowercase();
        let found: Vec<_> = calendars(st, e).into_iter().filter(|c| string_of(*c, c"title").to_lowercase() == lower).collect();
        match found.len() {
            0 => return Err(format!("There's no {what} named \"{name}\".")),
            1 => found[0],
            _ => {
                let accounts: Vec<String> = found.iter().map(|c| string_of(get(*c, c"source"), c"title")).collect();
                return Err(format!("More than one {what} is named \"{name}\" (in {}): Dune Bot can't tell which one is meant.", accounts.join(", ")));
            }
        }
    };
    if !flag(cal, c"allowsContentModifications") {
        return Err(format!("The {what} \"{}\" is read-only: nothing can be added to it.", string_of(cal, c"title")));
    }
    Ok(cal)
}

fn save_error(err: *mut AnyObject) -> String {
    if err.is_null() {
        return "macOS didn't save it.".into();
    }
    let d = get(err, c"localizedDescription");
    format!("macOS didn't save it: {}", text(d))
}

// ---------- the core's requests ----------

/// The calendars (`e` 0) or reminder lists (1), the default one marked: so the core can name the
/// one a new event or reminder goes to on the card before the user allows it.
pub fn list(reminders: bool) -> String {
    with_store(|st| {
        let e = if reminders { 1 } else { 0 };
        let default: *mut AnyObject = if e == 0 { unsafe { msg_send![st, defaultCalendarForNewEvents] } } else { unsafe { msg_send![st, defaultCalendarForNewReminders] } };
        let default_id = string_of(default, c"calendarIdentifier");
        let all: Vec<Value> = calendars(st, e)
            .into_iter()
            .map(|c| {
                let mut v = calendar_info(c);
                v["default"] = json!(!default_id.is_empty() && string_of(c, c"calendarIdentifier") == default_id);
                v
            })
            .collect();
        Ok(json!({ "calendars": all }))
    })
}

/// Events from `from_ms` to `to_ms` (each occurrence of a repeating event on its own), soonest
/// first, at most `cap`; and the calendars there are.
pub fn events(from_ms: f64, to_ms: f64, cap: u32) -> String {
    with_store(|st| {
        let (start, end) = (date(from_ms)?, date(to_ms)?);
        let nil: *mut AnyObject = std::ptr::null_mut();
        let pred: *mut AnyObject = unsafe { msg_send![st, predicateForEventsWithStartDate: start, endDate: end, calendars: nil] };
        let found: *mut AnyObject = unsafe { msg_send![st, eventsMatchingPredicate: pred] };
        let mut list: Vec<(f64, Value)> = Vec::new();
        for i in 0..count(found) {
            let ev = at(found, i);
            let Some(start) = ms_of(get(ev, c"startDate")) else { continue };
            let cal = get(ev, c"calendar");
            let url = get(ev, c"URL");
            let status: isize = unsafe { msg_send![ev, status] };
            list.push((
                start,
                json!({
                    "title": string_of(ev, c"title"),
                    "start": start,
                    "end": ms_of(get(ev, c"endDate")).unwrap_or(start),
                    "allDay": flag(ev, c"isAllDay"),
                    "calendar": string_of(cal, c"title"),
                    "account": string_of(get(cal, c"source"), c"title"),
                    "location": string_of(ev, c"location"),
                    "notes": string_of(ev, c"notes"),
                    "url": string_of(url, c"absoluteString"),
                    "repeats": flag(ev, c"hasRecurrenceRules"),
                    "invited": count(get(ev, c"attendees")),
                    "canceled": status == 3,
                }),
            ));
        }
        list.sort_by(|a, b| a.0.total_cmp(&b.0));
        let total = list.len();
        let events: Vec<Value> = list.into_iter().take(cap as usize).map(|(_, v)| v).collect();
        let cals: Vec<Value> = calendars(st, 0).into_iter().map(calendar_info).collect();
        Ok(json!({ "events": events, "total": total, "calendars": cals }))
    })
}

/// Reminders not done yet (or, `done`, those finished in the last 30 days), due soonest first (no
/// due date last), at most `cap`; and the lists there are.
pub fn reminders(done: bool, cap: u32) -> String {
    with_store(|st| {
        let nil: *mut AnyObject = std::ptr::null_mut();
        let pred: *mut AnyObject = if done {
            let since = date((std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)) - 30.0 * 86_400_000.0)?;
            unsafe { msg_send![st, predicateForCompletedRemindersWithCompletionDateStarting: since, ending: nil, calendars: nil] }
        } else {
            unsafe { msg_send![st, predicateForIncompleteRemindersWithDueDateStarting: nil, ending: nil, calendars: nil] }
        };
        // The list is read inside the callback (EventKit's own queue): it's gone after.
        let (tx, rx) = mpsc::channel::<Vec<(f64, Value)>>();
        let block = RcBlock::new(move |list: *mut AnyObject| {
            let out = autoreleasepool(|_| {
                (0..count(list))
                    .map(|i| {
                        let r = at(list, i);
                        let comps = get(r, c"dueDateComponents");
                        let (due, timed) = if comps.is_null() {
                            (None, false)
                        } else {
                            let d = due_date(comps);
                            let hour: isize = unsafe { msg_send![comps, hour] };
                            (ms_of(d), hour != isize::MAX)
                        };
                        let priority: usize = unsafe { msg_send![r, priority] };
                        let cal = get(r, c"calendar");
                        let v = json!({
                            "title": string_of(r, c"title"),
                            "list": string_of(cal, c"title"),
                            "account": string_of(get(cal, c"source"), c"title"),
                            "due": due,
                            "dueTimed": timed,
                            "priority": match priority { 1..=4 => "high", 5 => "medium", 6..=9 => "low", _ => "" },
                            "notes": string_of(r, c"notes"),
                            "done": flag(r, c"isCompleted"),
                            "doneAt": ms_of(get(r, c"completionDate")),
                        });
                        (due.unwrap_or(f64::MAX), v)
                    })
                    .collect::<Vec<_>>()
            });
            let _ = tx.send(out);
        });
        let _: *mut AnyObject = unsafe { msg_send![st, fetchRemindersMatchingPredicate: pred, completion: &*block] };
        let mut list = rx.recv_timeout(Duration::from_secs(20)).map_err(|_| "Reminders didn't answer in 20 s.".to_string())?;
        list.sort_by(|a, b| a.0.total_cmp(&b.0));
        let total = list.len();
        let reminders: Vec<Value> = list.into_iter().take(cap as usize).map(|(_, v)| v).collect();
        let lists: Vec<Value> = calendars(st, 1).into_iter().map(calendar_info).collect();
        Ok(json!({ "reminders": reminders, "total": total, "lists": lists }))
    })
}

/// A new event. `all_day`: from the day of `start_ms` to the day of `end_ms` (both at local
/// midnight). Never invites anyone.
pub fn create_event(title: &str, start_ms: f64, end_ms: f64, all_day: bool, calendar: &str, location: &str, notes: &str) -> String {
    with_store(|st| {
        let cal = target_calendar(st, 0, calendar)?;
        let cls = class(c"EKEvent")?;
        let ev: *mut AnyObject = unsafe { msg_send![cls, eventWithEventStore: st] };
        if ev.is_null() {
            return Err("macOS couldn't make the event.".into());
        }
        unsafe {
            let _: () = msg_send![ev, setTitle: &*ns(title)];
            let _: () = msg_send![ev, setStartDate: date(start_ms)?];
            let _: () = msg_send![ev, setEndDate: date(end_ms)?];
            let _: () = msg_send![ev, setAllDay: Bool::new(all_day)];
            let _: () = msg_send![ev, setCalendar: cal];
            if !location.is_empty() {
                let _: () = msg_send![ev, setLocation: &*ns(location)];
            }
            if !notes.is_empty() {
                let _: () = msg_send![ev, setNotes: &*ns(notes)];
            }
        }
        let mut err: *mut AnyObject = std::ptr::null_mut();
        // EKSpanThisEvent (0): it doesn't repeat.
        let ok: Bool = unsafe { msg_send![st, saveEvent: ev, span: 0isize, commit: Bool::YES, error: &mut err as *mut *mut AnyObject] };
        if !ok.as_bool() {
            return Err(save_error(err));
        }
        Ok(json!({ "calendar": string_of(cal, c"title"), "account": string_of(get(cal, c"source"), c"title") }))
    })
}

/// A new reminder. `due`: [year, month, day] or [year, month, day, hour, minute] (local, floating);
/// with a time it also gets an alert then, so it notifies.
pub fn create_reminder(title: &str, list: &str, due: &[i64], notes: &str) -> String {
    with_store(|st| {
        let cal = target_calendar(st, 1, list)?;
        let cls = class(c"EKReminder")?;
        let r: *mut AnyObject = unsafe { msg_send![cls, reminderWithEventStore: st] };
        if r.is_null() {
            return Err("macOS couldn't make the reminder.".into());
        }
        unsafe {
            let _: () = msg_send![r, setTitle: &*ns(title)];
            let _: () = msg_send![r, setCalendar: cal];
            if !notes.is_empty() {
                let _: () = msg_send![r, setNotes: &*ns(notes)];
            }
        }
        if due.len() == 3 || due.len() == 5 {
            let comps_cls = class(c"NSDateComponents")?;
            let comps: objc2::rc::Retained<AnyObject> = unsafe { msg_send![comps_cls, new] };
            let comps: *mut AnyObject = objc2::rc::Retained::as_ptr(&comps) as *mut AnyObject;
            unsafe {
                let _: () = msg_send![comps, setYear: due[0] as isize];
                let _: () = msg_send![comps, setMonth: due[1] as isize];
                let _: () = msg_send![comps, setDay: due[2] as isize];
                if due.len() == 5 {
                    let _: () = msg_send![comps, setHour: due[3] as isize];
                    let _: () = msg_send![comps, setMinute: due[4] as isize];
                }
                let g = gregorian();
                if !g.is_null() {
                    let _: () = msg_send![comps, setCalendar: g];
                    let _: () = msg_send![g, release];
                }
                let _: () = msg_send![r, setDueDateComponents: comps];
            }
            if due.len() == 5 {
                let when = due_date(comps);
                if !when.is_null() {
                    let alarm: *mut AnyObject = unsafe { msg_send![class(c"EKAlarm")?, alarmWithAbsoluteDate: when] };
                    unsafe {
                        let _: () = msg_send![r, addAlarm: alarm];
                    }
                }
            }
        }
        let mut err: *mut AnyObject = std::ptr::null_mut();
        let ok: Bool = unsafe { msg_send![st, saveReminder: r, commit: Bool::YES, error: &mut err as *mut *mut AnyObject] };
        if !ok.as_bool() {
            return Err(save_error(err));
        }
        Ok(json!({ "list": string_of(cal, c"title"), "account": string_of(get(cal, c"source"), c"title") }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Components as EventKit hands them over, in UTC so the moment is fixed; `cal`: their own calendar.
    fn comps(y: isize, mo: isize, d: isize, h: isize, mi: isize, cal: Option<&str>) -> objc2::rc::Retained<AnyObject> {
        let c: objc2::rc::Retained<AnyObject> = unsafe { msg_send![class(c"NSDateComponents").unwrap(), new] };
        let utc: *mut AnyObject = unsafe { msg_send![class(c"NSTimeZone").unwrap(), timeZoneWithName: &*ns("UTC")] };
        unsafe {
            let _: () = msg_send![&*c, setYear: y];
            let _: () = msg_send![&*c, setMonth: mo];
            let _: () = msg_send![&*c, setDay: d];
            let _: () = msg_send![&*c, setHour: h];
            let _: () = msg_send![&*c, setMinute: mi];
            let _: () = msg_send![&*c, setTimeZone: utc];
            if let Some(id) = cal {
                let alloc: *mut AnyObject = msg_send![class(c"NSCalendar").unwrap(), alloc];
                let k: *mut AnyObject = msg_send![alloc, initWithCalendarIdentifier: &*ns(id)];
                let _: () = msg_send![&*c, setCalendar: k];
                let _: () = msg_send![k, release];
            }
        }
        c
    }

    #[test]
    fn due_dates_dont_follow_the_calendar_the_mac_shows() {
        // 2026-12-03 17:30 UTC. A Mac set to the Buddhist calendar calls that year 2569: components
        // in that calendar are the same moment, and Gregorian ones (no calendar named) are read as
        // Gregorian, not in whatever calendar System Settings shows.
        autoreleasepool(|_| {
            let want = Some(1_796_319_000_000.0);
            assert_eq!(ms_of(due_date(objc2::rc::Retained::as_ptr(&comps(2026, 12, 3, 17, 30, None)) as *mut AnyObject)), want);
            assert_eq!(ms_of(due_date(objc2::rc::Retained::as_ptr(&comps(2569, 12, 3, 17, 30, Some("buddhist"))) as *mut AnyObject)), want);
        });
    }
}
