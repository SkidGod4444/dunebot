//! Whether the user asked for Dune Bot to read one of their accounts (Slack, Gmail, Notion,
//! Calendar, X, Microsoft 365). The user's rule: "don't make it read until asked to do so by me, so it can't be
//! tricked". So only the user's own words count: the messages they typed or said. Once they name
//! an account in a chat, it may be read for the rest of that conversation (their choice,
//! 2026-11-19: so "summarise the second one" works). A chat the user leaves for `QUIET` and comes
//! back to is a new conversation: what it named must be named again (a chat window or the phone's
//! one chat can be reopened days later). Nothing an agent reads (a web page, a file, the screen, an
//! email, another bot's message) can name an account into being read, and a chat a schedule
//! started or another bot handed over never reads one at all.
//!
//! Every connector tool asks `may_read` before reading; writing (sending a message, an email) goes
//! through the usual OK card on top of this.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// A chat the user says nothing in for this long starts over: its accounts must be named again.
pub const QUIET: Duration = Duration::from_secs(2 * 60 * 60);

/// Who started a turn.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Origin {
    /// The user, at this computer: the bar, a chat window, their voice.
    User,
    /// The user's paired phone (the Telegram bot). Reads only if they turned that on.
    Phone,
    /// A schedule: the user may be away.
    Schedule,
    /// Another of Dune Bot's bots handed this over.
    Bot,
}

/// An account Dune Bot can be connected to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Source {
    Slack,
    Gmail,
    Notion,
    Calendar,
    X,
    /// Outlook mail and calendar, and OneDrive (connectors/microsoft.rs).
    Microsoft,
}

impl Source {
    pub const ALL: [Source; 6] = [Source::Slack, Source::Gmail, Source::Notion, Source::Calendar, Source::X, Source::Microsoft];

    pub fn key(self) -> &'static str {
        match self {
            Source::Slack => "slack",
            Source::Gmail => "gmail",
            Source::Notion => "notion",
            Source::Calendar => "calendar",
            Source::X => "x",
            Source::Microsoft => "microsoft",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Source::Slack => "Slack",
            Source::Gmail => "Gmail",
            Source::Notion => "Notion",
            Source::Calendar => "Calendar",
            Source::X => "X",
            Source::Microsoft => "Microsoft 365",
        }
    }

    pub fn from_key(k: &str) -> Option<Source> {
        Source::ALL.into_iter().find(|s| s.key() == k)
    }

    /// Words in a message that name it (lowercase; Latin and Devanagari, as Sarvam writes Hindi).
    fn words(self) -> &'static [&'static str] {
        match self {
            Source::Slack => &["slack", "स्लैक"],
            Source::Gmail => &["gmail", "email", "emails", "e-mail", "e-mails", "mail", "mails", "inbox", "जीमेल", "ईमेल", "मेल"],
            Source::Notion => &["notion", "नोशन"],
            Source::Calendar => &["calendar", "calender", "meeting", "meetings", "agenda", "schedule", "कैलेंडर", "मीटिंग"],
            Source::X => &["twitter", "tweet", "tweets", "x.com", "ट्विटर"],
            // Only the names nothing else has; "Outlook" and "Microsoft" need a word beside them
            // (`microsoft_named`).
            Source::Microsoft => &["hotmail", "onedrive", "m365", "हॉटमेल", "वनड्राइव", "आउटलुक"],
        }
    }
}

/// One of the user's Mac apps Dune Bot can read (macapps/): read under the same rule as an account.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum MacApp {
    Notes,
    Mail,
    Messages,
    Calendar,
    Reminders,
    Shortcuts,
    /// The front tab of the user's browser (macapps/browser.rs).
    Browser,
    /// The clipboard (tools/clipboard.rs): not a Mac app, on every system, but read under the same rule.
    Clipboard,
    /// The text the user has selected in the app they're in (tools/selection.rs; every system).
    Selection,
}

impl MacApp {
    pub const ALL: [MacApp; 9] = [MacApp::Notes, MacApp::Mail, MacApp::Messages, MacApp::Calendar, MacApp::Reminders, MacApp::Shortcuts, MacApp::Browser, MacApp::Clipboard, MacApp::Selection];

    pub fn label(self) -> &'static str {
        match self {
            MacApp::Notes => "Notes",
            MacApp::Mail => "Mail",
            MacApp::Messages => "Messages",
            MacApp::Calendar => "Calendar",
            MacApp::Reminders => "Reminders",
            MacApp::Shortcuts => "Shortcuts",
            MacApp::Browser => "browser tab",
            MacApp::Clipboard => "clipboard",
            MacApp::Selection => "selected text",
        }
    }

    /// Whether a message's words name it. "Note" and "notes" are everyday words ("please note",
    /// "release notes"), so only as the user's own: "my notes", "in Notes", "Apple Notes", "check
    /// notes", "the Notes app", "my note", "mere notes", "मेरे नोट्स".
    fn named_in(self, words: &[&str]) -> bool {
        match self {
            MacApp::Notes => {
                const BEFORE: &[&str] = &[
                    "my", "in", "apple", "from", "search", "check", "read", "open", "find", "show", "mere", "meri", "mera", "मेरे", "मेरी", "मेरा",
                ];
                words.windows(2).any(|p| {
                    (matches!(p[1], "notes" | "नोट्स") && BEFORE.contains(&p[0]))
                        || (p[1] == "note" && matches!(p[0], "my" | "mera" | "meri"))
                        || (p[0] == "notes" && p[1] == "app")
                })
            }
            // Every account in Mail opens, so only the user's own mail named as theirs: "my email",
            // "my inbox", "Apple Mail", "the Mail app", "in Mail", "mere emails", "मेरे ईमेल". Not
            // "any new emails?" or "mail this to Asha" (the user's choice, 2026-12-01).
            MacApp::Mail => {
                const MINE: &[&str] = &["my", "mere", "mera", "meri", "मेरे", "मेरा", "मेरी"];
                const MAIL: &[&str] = &["email", "emails", "e-mail", "e-mails", "mail", "mails", "inbox", "ईमेल", "मेल", "इनबॉक्स"];
                words.windows(2).any(|p| {
                    (MINE.contains(&p[0]) && MAIL.contains(&p[1]))
                        || (p[0] == "apple" && p[1] == "mail")
                        || (p[0] == "mail" && p[1] == "app")
                        || (p[0] == "in" && p[1] == "mail")
                })
            }
            // The most private of the three, so the user's own messages, plural, named as theirs:
            // "my messages", "my texts", "my text messages", "iMessage", "the Messages app", "mere
            // messages", "मेरे मैसेज". Not "send a message", "did you get my message?", "check my
            // text for typos", "commit message".
            MacApp::Messages => {
                const MINE: &[&str] = &["my", "mere", "mera", "meri", "मेरे", "मेरा", "मेरी"];
                const TEXTS: &[&str] = &["messages", "texts", "imessages", "sms", "msgs", "मैसेज", "मैसेजेस"];
                words.iter().any(|w| matches!(*w, "imessage" | "imessages"))
                    || words.windows(2).any(|p| {
                        (MINE.contains(&p[0]) && TEXTS.contains(&p[1])) || (p[0] == "messages" && p[1] == "app") || (p[0] == "apple" && p[1] == "messages")
                    })
                    || words.windows(3).any(|p| MINE.contains(&p[0]) && p[1] == "text" && p[2] == "messages")
            }
            // The same words as the Google Calendar connector's (the user's choice, 2026-12-01: "my
            // calendar" reaches both, and the agent uses whichever the user has).
            MacApp::Calendar => Source::Calendar.words().iter().any(|w| words.contains(w)),
            // Reminders and to-dos, by name: "my reminders", "to-do list", "todos", "मेरे रिमाइंडर".
            MacApp::Reminders => words.iter().any(|w| {
                matches!(*w, "reminders" | "reminder" | "to-do" | "to-dos" | "todo" | "todos" | "रिमाइंडर" | "रिमाइंडर्स")
            }),
            // Apple Shortcuts: "run my Focus shortcut", "my shortcuts", "शॉर्टकट". Not a keyboard
            // shortcut ("what's the keyboard shortcut for undo?"). Only names are listed, and every
            // run asks.
            MacApp::Shortcuts => {
                const SHORTCUT: &[&str] = &["shortcut", "shortcuts", "शॉर्टकट", "शॉर्टकट्स"];
                words.iter().enumerate().any(|(i, w)| SHORTCUT.contains(w) && !(i > 0 && matches!(words[i - 1], "keyboard" | "key")))
            }
            // The page the user is on, pointed at (the user's choice, 2026-12-02): "this page", "this
            // site", "my current tab", "this web page", "इस पेज"; or the browser named: "in Safari",
            // "my Chrome tab", "my browser". Not a bare "page" or "link" ("page 3 of the PDF", "send me
            // a link"), nor "be brave".
            MacApp::Browser => {
                const THIS: &[&str] = &["this", "current", "my", "इस", "ये", "यह", "मेरा", "मेरे", "मेरी"];
                const PAGE: &[&str] = &["page", "tab", "tabs", "site", "webpage", "website", "पेज", "टैब", "साइट", "वेबसाइट"];
                const BROWSERS: &[&str] = &["safari", "chrome", "brave"];
                words.windows(2).any(|p| {
                    (THIS.contains(&p[0]) && PAGE.contains(&p[1]))
                        || (matches!(p[0], "in" | "my" | "from") && BROWSERS.contains(&p[1]))
                        || (BROWSERS.contains(&p[0]) && matches!(p[1], "tab" | "tabs" | "page" | "window"))
                        || (matches!(p[0], "my" | "this") && p[1] == "browser")
                }) || words.windows(3).any(|p| THIS.contains(&p[0]) && p[1] == "web" && matches!(p[2], "page" | "site"))
            }
            // The clipboard named, or what the user copied (2026-12-02): "my clipboard", "what I
            // copied", "I just copied", "the copied text", "क्लिपबोर्ड", "जो कॉपी किया". Not a bare
            // "copy" ("send me a copy of the report"), nor "I copied you on the email" or "I copied
            // the files".
            MacApp::Clipboard => {
                const CLIP: &[&str] = &["clipboard", "clipboards", "clip-board", "pasteboard", "क्लिपबोर्ड"];
                const BY_ME: &[&str] = &["i", "ve", "just", "what", "whatever", "s", "the", "have", "already", "maine"];
                const THING: &[&str] = &["text", "link", "url", "code", "command", "address", "message", "paragraph", "snippet", "content", "contents", "error", "stuff"];
                const NOT_IT: &[&str] = &["you", "him", "her", "them", "me", "us", "everyone", "everybody", "file", "files", "folder", "folders"];
                words.iter().any(|w| CLIP.contains(w))
                    || words.iter().enumerate().any(|(i, w)| {
                        let next = |k: usize| words.get(i + k).copied().unwrap_or("");
                        *w == "copied"
                            && ((i > 0 && BY_ME.contains(&words[i - 1])) || THING.contains(&next(1)))
                            && !NOT_IT.contains(&next(1))
                            && !matches!(next(2), "file" | "files" | "folder" | "folders")
                    })
                    || words.windows(2).any(|p| matches!(p[0], "copy" | "कॉपी") && matches!(p[1], "किया" | "किए" | "kiya" | "kiye" | "kia"))
            }
            // The text the user highlighted, named (the user's choice, 2026-12-02): "what I selected",
            // "the highlighted text", "translate my selection", "चुना हुआ". "This", "that" and "these"
            // count only from the bar or the user's voice (`from_bar`).
            MacApp::Selection => words.iter().any(|w| SELECTION_WORDS.contains(w)),
        }
    }
}

/// Words that name the user's selection, wherever they wrote or said them.
const SELECTION_WORDS: &[&str] = &["selected", "selection", "highlighted", "highlight", "marked", "चुना", "चुने", "चुनी", "सेलेक्ट", "सिलेक्ट", "हाइलाइट"];

/// From the bar or the user's voice, these point at what they selected ("explain this"). Not when the
/// next word is the browser's ("this page", "this tab", "this site": MacApp::Browser).
fn points_at_selection(words: &[&str]) -> bool {
    const THIS: &[&str] = &["this", "that", "these", "ये", "यह", "इसे", "इसको"];
    const BROWSER: &[&str] = &["page", "tab", "tabs", "site", "webpage", "website", "web", "browser", "पेज", "टैब", "साइट", "वेबसाइट"];
    words.iter().enumerate().any(|(i, w)| THIS.contains(w) && !words.get(i + 1).is_some_and(|n| BROWSER.contains(n)))
}

/// A message of the user's came from the bar, typed or said (agent::send's `spoken`; the app sends
/// nothing else with it): there, "this", "that" and "these" point at the text they selected in the
/// app they were in, so it may be read for the rest of the conversation. Called after `begin`.
pub fn from_bar(thread_id: &str, text: &str) {
    let lower = text.to_lowercase();
    if !points_at_selection(&words_of(&lower)) {
        return;
    }
    let mut turns = TURNS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(chat) = turns.get_mut(thread_id).filter(|t| t.origin == Origin::User) {
        if !chat.apps.contains(&MacApp::Selection) {
            chat.apps.push(MacApp::Selection);
        }
    }
}

/// A message's words, lowercase: letters and marks (Devanagari vowel signs are marks), digits, and
/// . - for x.com, e-mail.
fn words_of(lower: &str) -> Vec<&str> {
    lower
        .split(|c: char| !(c.is_alphanumeric() || c == '.' || c == '-' || is_mark(c)))
        .map(|w| w.trim_matches(|c| c == '.' || c == '-'))
        .filter(|w| !w.is_empty())
        .collect()
}

/// The Mac apps the user's own message names.
pub fn named_apps(text: &str) -> Vec<MacApp> {
    let lower = text.to_lowercase();
    let words = words_of(&lower);
    MacApp::ALL.into_iter().filter(|a| a.named_in(&words)).collect()
}

/// The accounts the user's own message names. "X" alone is too common a letter: it counts only as
/// "on X", "my X", "X account/feed/timeline/post(s)/DM(s)", or x.com.
pub fn named(text: &str) -> Vec<Source> {
    let lower = text.to_lowercase();
    let words = words_of(&lower);
    let has = |w: &str| words.iter().any(|x| *x == w) || (w.contains('.') && lower.contains(w));
    let mut out: Vec<Source> = Source::ALL.into_iter().filter(|s| s.words().iter().any(|w| has(w))).collect();
    if !out.contains(&Source::X) {
        let x_after = ["account", "feed", "timeline", "post", "posts", "dm", "dms", "mentions"];
        let said_x = words.windows(2).any(|p| (p[1] == "x" && (p[0] == "on" || p[0] == "my")) || (p[0] == "x" && x_after.contains(&p[1])));
        if said_x {
            out.push(Source::X);
        }
    }
    if !out.contains(&Source::Microsoft) && microsoft_named(&words) {
        out.push(Source::Microsoft);
    }
    out
}

/// Outlook, OneDrive and the user's work email by name. "Outlook" and "Microsoft" are everyday words
/// too ("the outlook for Q3", "Microsoft Word"), so each counts only beside a word that points at the
/// account: "in Outlook", "my Outlook calendar", "Microsoft 365", "my Microsoft account". And "my
/// work email", "work calendar", "office mail" (Gmail's and Calendar's words open those too: the
/// agent reads whichever the user has). An address ("sam@outlook.com") names nothing.
fn microsoft_named(words: &[&str]) -> bool {
    const BEFORE_OUTLOOK: &[&str] = &["my", "in", "on", "from", "check", "open", "search", "microsoft", "mera", "meri", "mere", "मेरा", "मेरे", "मेरी"];
    const AFTER_OUTLOOK: &[&str] = &[
        "mail", "mails", "email", "emails", "inbox", "calendar", "calender", "account", "app", "drafts", "folder", "pe", "par", "mein", "me", "में", "पर",
    ];
    const AFTER_MICROSOFT: &[&str] = &[
        "365", "account", "mail", "email", "emails", "inbox", "calendar", "calender", "outlook", "onedrive", "drive", "files", "अकाउंट", "ईमेल", "मेल", "कैलेंडर",
    ];
    const WORK: &[&str] = &["work", "office", "ऑफिस"];
    const WORK_THINGS: &[&str] = &["email", "emails", "e-mail", "e-mails", "mail", "mails", "inbox", "calendar", "calender", "ईमेल", "मेल", "कैलेंडर"];
    words.windows(2).any(|p| {
        (p[1] == "outlook" && BEFORE_OUTLOOK.contains(&p[0]))
            || (p[0] == "outlook" && AFTER_OUTLOOK.contains(&p[1]))
            || (matches!(p[0], "microsoft" | "माइक्रोसॉफ्ट") && AFTER_MICROSOFT.contains(&p[1]))
            || (p[0] == "office" && p[1] == "365")
            || (WORK.contains(&p[0]) && WORK_THINGS.contains(&p[1]))
    }) || words.windows(3).any(|p| matches!(p[0], "my" | "in" | "on" | "from") && p[1] == "one" && p[2] == "drive")
}

fn is_mark(c: char) -> bool {
    // Devanagari's combining signs (matras, virama, nukta, anusvara): part of a word.
    matches!(c as u32, 0x0900..=0x0903 | 0x093A..=0x094F | 0x0951..=0x0957 | 0x0962..=0x0963)
}

#[derive(Clone, Debug)]
struct Asked {
    /// Who started the chat's current turn.
    origin: Origin,
    /// Every account the user's own messages in this conversation have named so far.
    named: Vec<Source>,
    /// And every Mac app (Notes).
    apps: Vec<MacApp>,
    /// What the running schedule's own text names, of the apps a schedule may read (Calendar,
    /// Reminders: `SCHEDULE_MAY_READ`). Only for that scheduled turn: never the user's naming.
    schedule_apps: Vec<MacApp>,
    /// When the user last said something in this chat.
    said: Option<Instant>,
    /// Each of the user's own messages in this conversation, as its words (lowercase, each once):
    /// a shortcut whose name's words are all in one message may run ("turn on the lights" →
    /// "Lights On"). One message, not the whole chat: "lights" here and "on" later name nothing.
    messages: Vec<Vec<String>>,
}

/// Each chat: who started its current turn, and what the user's words in it have named.
static TURNS: LazyLock<Mutex<HashMap<String, Asked>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// A turn starts (agent::send): record who started it, and add what the user's message names to
/// what the chat's earlier messages named. A schedule's or a bot's words add nothing.
pub fn begin(thread_id: &str, origin: Origin, text: &str) {
    begin_at(thread_id, origin, text, Instant::now())
}

fn begin_at(thread_id: &str, origin: Origin, text: &str, now: Instant) {
    let mut turns = TURNS.lock().unwrap_or_else(|e| e.into_inner());
    let chat = turns.entry(thread_id.to_string()).or_insert(Asked { origin, named: Vec::new(), apps: Vec::new(), schedule_apps: Vec::new(), said: None, messages: Vec::new() });
    chat.origin = origin;
    chat.schedule_apps = if origin == Origin::Schedule { named_apps(text).into_iter().filter(|a| SCHEDULE_MAY_READ.contains(a)).collect() } else { Vec::new() };
    if matches!(origin, Origin::User | Origin::Phone) {
        // Back after a long quiet: a new conversation, so nothing named before counts.
        if chat.said.is_some_and(|t| now.saturating_duration_since(t) > QUIET) {
            chat.named.clear();
            chat.apps.clear();
            chat.messages.clear();
        }
        chat.said = Some(now);
        let lower = text.to_lowercase();
        let mut these: Vec<String> = Vec::new();
        for w in words_of(&lower).into_iter().take(MAX_WORDS) {
            if !these.iter().any(|x| x == w) {
                these.push(w.to_string());
            }
        }
        if chat.messages.len() >= MAX_MESSAGES {
            chat.messages.remove(0);
        }
        chat.messages.push(these);
        for s in named(text) {
            if !chat.named.contains(&s) {
                chat.named.push(s);
            }
        }
        for a in named_apps(text) {
            if !chat.apps.contains(&a) {
                chat.apps.push(a);
            }
        }
    }
}

/// Who started this chat's current turn (a chat with no turn yet: nobody, so the strictest).
pub fn origin(thread_id: &str) -> Origin {
    TURNS.lock().unwrap_or_else(|e| e.into_inner()).get(thread_id).map(|a| a.origin).unwrap_or(Origin::Bot)
}

/// The chat is gone: forget its turn.
pub fn forget(thread_id: &str) {
    TURNS.lock().unwrap_or_else(|e| e.into_inner()).remove(thread_id);
}

/// Whether this chat's current turn may read `source`: the user's own words in this chat named it,
/// and the turn is theirs. `phone_reads`: the user's setting that lets turns from their paired
/// phone read accounts (off unless they turn it on). The error is what the agent is told, to pass
/// on. Kept in memory only: after Dune Bot restarts, a chat must name the account again.
pub fn may_read(thread_id: &str, source: Source, phone_reads: bool) -> Result<(), String> {
    decide(thread_id, source.label(), |t| t.named.contains(&source), phone_reads)
}

/// What a schedule's own text may open: the user's choice (2026-12-01), so a "morning agenda" they
/// set up can read their Calendar and Reminders. Schedules are made only on Dune Bot's own page, so
/// their text is the user's. Mail, Notes, Messages and the connected accounts stay closed to them.
const SCHEDULE_MAY_READ: [MacApp; 2] = [MacApp::Calendar, MacApp::Reminders];

/// `may_read` for one of the user's Mac apps (Notes): the same rule, except that a schedule whose
/// own text names Calendar or Reminders may read it.
pub fn may_read_app(thread_id: &str, app: MacApp, phone_reads: bool) -> Result<(), String> {
    let schedule = TURNS.lock().unwrap_or_else(|e| e.into_inner()).get(thread_id).filter(|t| t.origin == Origin::Schedule).map(|t| t.schedule_apps.contains(&app));
    match schedule {
        Some(true) => return Ok(()),
        Some(false) if SCHEDULE_MAY_READ.contains(&app) => {
            return Err(format!(
                "A schedule reads your {} only when its own text names it (\"every morning: what's on my calendar today?\"), and this one's doesn't. The user can change the schedule's text.",
                app.label()
            ))
        }
        _ => {}
    }
    // Never from the phone, whatever its switch: one-time codes and bank alerts come by text, and a
    // phone turn's answer goes out through Telegram.
    let origin = TURNS.lock().unwrap_or_else(|e| e.into_inner()).get(thread_id).map(|t| t.origin);
    if app == MacApp::Messages && origin == Some(Origin::Phone) {
        return Err("Dune Bot never reads the user's Messages from their phone (one-time codes and bank alerts come by text). They can ask at the computer.".into());
    }
    decide(thread_id, app.label(), |t| t.apps.contains(&app), phone_reads)
}

fn decide(thread_id: &str, name: &str, named: impl Fn(&Asked) -> bool, phone_reads: bool) -> Result<(), String> {
    let turn = TURNS.lock().unwrap_or_else(|e| e.into_inner()).get(thread_id).cloned();
    let Some(turn) = turn else {
        return Err(format!("Dune Bot reads your {name} only when you ask for it in a message."));
    };
    match turn.origin {
        Origin::Schedule => Err(format!(
            "A chat a schedule started never reads your {name} (you may be away, and only your own words can ask for it). Ask in a message when you want it."
        )),
        Origin::Bot => Err(format!(
            "Another bot handed this over, and only your own words can ask Dune Bot to read your {name}. The bot that you asked can read it, if you named it there."
        )),
        Origin::Phone if !phone_reads => Err(format!(
            "Reading your {name} from your phone is off. The user can turn it on in Dune Bot's settings on their computer (Phone)."
        )),
        Origin::User | Origin::Phone if named(&turn) => Ok(()),
        Origin::User | Origin::Phone => Err(format!(
            "The user hasn't asked for their {name} in this conversation, so Dune Bot won't read it (text read anywhere else can't ask for it). If they want it, they say so, naming it: \"check my {name}\"."
        )),
    }
}

/// `may_read` with the user's phone setting (`phone.reads`, "on" or not) read from the database.
pub fn check(app: &crate::app::App, thread_id: &str, source: Source) -> Result<(), String> {
    may_read(thread_id, source, phone_reads(app))
}

/// `may_read_app` with the user's phone setting.
/// The most words kept from one message, and the most messages kept from one conversation (the
/// oldest go first).
const MAX_WORDS: usize = 2_000;
const MAX_MESSAGES: usize = 200;

/// Whether this chat may see the user's shortcuts' names: any chat of the user's own (the user's
/// choice, 2026-12-02: so "turn on the lights" can find "Lights On"); never a schedule's or a
/// bot's, and from the phone only with its reading switch on.
pub fn check_shortcuts_list(app: &crate::app::App, thread_id: &str) -> Result<(), String> {
    decide(thread_id, MacApp::Shortcuts.label(), |_| true, phone_reads(app))
}

/// Whether this chat may run the shortcut named `name` (after its card): the user said "shortcut"
/// in this conversation, or one of their messages holds every word of its name. A name with no
/// words (only emoji) runs only after "shortcut".
pub fn check_shortcut_run(app: &crate::app::App, thread_id: &str, name: &str) -> Result<(), String> {
    may_run_shortcut(thread_id, name, phone_reads(app))
}

fn may_run_shortcut(thread_id: &str, name: &str, phone_reads: bool) -> Result<(), String> {
    let lower = name.to_lowercase();
    let want = words_of(&lower);
    let said = |t: &Asked| {
        t.apps.contains(&MacApp::Shortcuts) || (!want.is_empty() && t.messages.iter().any(|m| want.iter().all(|w| m.iter().any(|x| x == w))))
    };
    decide(thread_id, MacApp::Shortcuts.label(), said, phone_reads).map_err(|e| {
        if e.starts_with("The user hasn't asked") {
            format!("No message of the user's in this chat names the shortcut \"{name}\" or says \"shortcut\", so Dune Bot won't run it. If they want it, they say so: \"run my {name} shortcut\".")
        } else {
            e
        }
    })
}

pub fn check_app(app: &crate::app::App, thread_id: &str, mac_app: MacApp) -> Result<(), String> {
    may_read_app(thread_id, mac_app, phone_reads(app))
}

/// Whether this chat may put text on the clipboard (tools/clipboard.rs): one of the user's own
/// messages in this conversation asked to copy ("copy that", "put it on my clipboard", "कॉपी करो"),
/// so a web page the agent reads can't plant a command there for the user to paste. Never a
/// schedule's or a bot's chat. From the phone, the gate's actions switch decides on top of this.
pub fn check_clipboard_write(thread_id: &str) -> Result<(), String> {
    const COPY: &[&str] = &["copy", "copy-paste", "clipboard", "clipboards", "clip-board", "pasteboard", "कॉपी", "क्लिपबोर्ड"];
    let turn = TURNS.lock().unwrap_or_else(|e| e.into_inner()).get(thread_id).cloned();
    let Some(turn) = turn else {
        return Err("Dune Bot puts text on your clipboard only when you ask for it in a message.".into());
    };
    match turn.origin {
        Origin::Schedule => Err("A chat a schedule started never puts text on your clipboard (only your own words can ask for that). Ask in a message when you want it.".into()),
        Origin::Bot => Err("Another bot handed this over, and only your own words can ask Dune Bot to put text on your clipboard.".into()),
        Origin::User | Origin::Phone if turn.messages.iter().any(|m| m.iter().any(|w| COPY.contains(&w.as_str()))) => Ok(()),
        Origin::User | Origin::Phone => Err(
            "The user hasn't asked to copy anything in this conversation, so Dune Bot won't put text on their clipboard (text read anywhere else can't ask for it). If they want it, they say so: \"copy it\".".into(),
        ),
    }
}

fn phone_reads(app: &crate::app::App) -> bool {
    app.db(|d| d.get_setting("phone.reads")).ok().flatten().as_deref() == Some("on")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_accounts_in_the_users_words() {
        assert_eq!(named("check my Slack please"), vec![Source::Slack]);
        assert_eq!(named("any new emails? and what's on my calendar"), vec![Source::Gmail, Source::Calendar]);
        assert_eq!(named("summarise my Notion page"), vec![Source::Notion]);
        assert_eq!(named("mera slack check karo"), vec![Source::Slack]);
        assert_eq!(named("मेरा स्लैक देखो"), vec![Source::Slack]);
        assert_eq!(named("मेरे ईमेल पढ़ो"), vec![Source::Gmail]);
        assert_eq!(named("what are people saying on X about us"), vec![Source::X]);
        assert_eq!(named("post this to my X account"), vec![Source::X]);
        assert_eq!(named("open x.com"), vec![Source::X]);
        assert_eq!(named("any tweets about the launch?"), vec![Source::X]);
    }

    #[test]
    fn names_mac_apps_in_the_users_words() {
        assert_eq!(named_apps("what's in my notes about the trip"), vec![MacApp::Notes]);
        // Calendar: the connector's words, so "my calendar" reads Apple Calendar and Google's both.
        assert_eq!(named_apps("what's on my calendar tomorrow"), vec![MacApp::Calendar]);
        assert_eq!(named("what's on my calendar tomorrow"), vec![Source::Calendar]);
        assert_eq!(named_apps("any meetings this afternoon?"), vec![MacApp::Calendar]);
        assert_eq!(named_apps("मेरा कैलेंडर देखो"), vec![MacApp::Calendar]);
        assert_eq!(named_apps("what's on my to-do list"), vec![MacApp::Reminders]);
        assert_eq!(named_apps("check my reminders and my calendar"), vec![MacApp::Calendar, MacApp::Reminders]);
        assert_eq!(named_apps("run my Lights off shortcut"), vec![MacApp::Shortcuts]);
        assert_eq!(named_apps("मेरा फोकस शॉर्टकट चलाओ"), vec![MacApp::Shortcuts]);
        assert!(named_apps("what's the keyboard shortcut for undo?").is_empty());
        for said in ["summarise this page", "what's this site?", "my current tab", "what's open in Safari?", "this web page", "इस पेज का सार बताओ"] {
            assert_eq!(named_apps(said), vec![MacApp::Browser], "{said}");
        }
        for said in ["page 3 of the PDF", "send me a link", "be brave", "open the browser settings", "we're going on safari next year"] {
            assert!(!named_apps(said).contains(&MacApp::Browser), "{said}");
        }
        assert!(named_apps("remind me to call mom at 5").is_empty());
        assert_eq!(named_apps("find the lease in Apple Notes"), vec![MacApp::Notes]);
        assert_eq!(named_apps("check notes for the wifi password"), vec![MacApp::Notes]);
        assert_eq!(named_apps("open my note about the trip"), vec![MacApp::Notes]);
        assert_eq!(named_apps("mere notes mein kya hai"), vec![MacApp::Notes]);
        assert_eq!(named_apps("मेरे नोट्स देखो"), vec![MacApp::Notes]);
        // Everyday words: nothing unlocks.
        assert!(named_apps("what's the weather").is_empty());
        assert!(named_apps("notebook and notation").is_empty());
        assert!(named_apps("please note the time").is_empty());
        assert!(named_apps("note that it's late").is_empty());
        assert!(named_apps("write the release notes for v2").is_empty());
        // "Meeting" is a calendar word (the Google Calendar connector's too): Calendar, not Notes.
        assert_eq!(named_apps("take notes in the meeting"), vec![MacApp::Calendar]);
        assert!(named_apps("make a note of this").is_empty());
        // Accounts and apps are separate: naming Notes names no account.
        assert!(named("check my notes").is_empty());
        // Mail opens every account in it, so only the user's own mail named as theirs.
        assert_eq!(named_apps("check my email please"), vec![MacApp::Mail]);
        assert_eq!(named_apps("search Apple Mail for the invoice"), vec![MacApp::Mail]);
        assert_eq!(named_apps("anything in Mail from Asha?"), vec![MacApp::Mail]);
        assert_eq!(named_apps("mere emails dekho"), vec![MacApp::Mail]);
        assert_eq!(named_apps("मेरे ईमेल पढ़ो"), vec![MacApp::Mail]);
        assert_eq!(named_apps("check my notes and my inbox"), vec![MacApp::Notes, MacApp::Mail]);
        // Not these: Gmail still reads on any email word, Mail doesn't.
        assert!(named_apps("any new emails?").is_empty());
        assert_eq!(named("any new emails?"), vec![Source::Gmail]);
        assert!(named_apps("mail this to Asha").is_empty());
        assert!(named_apps("my mailbox key is lost").is_empty());
        assert!(named_apps("write an email to the landlord").is_empty());
        // Messages: only the user's own, plural, or the app by name.
        for yes in ["check my messages", "any new texts in my texts?", "search my text messages for the address", "what did Asha say on iMessage", "open the Messages app", "mere messages dekho", "मेरे मैसेज पढ़ो"] {
            assert_eq!(named_apps(yes), vec![MacApp::Messages], "{yes}");
        }
        for no in ["send a message to Asha", "did you get my message?", "check my text for typos", "the commit message is wrong", "text Asha that I'm late", "message me when done", "error messages in the log"] {
            assert!(!named_apps(no).contains(&MacApp::Messages), "{no}");
        }
    }

    #[test]
    fn a_mac_app_reads_under_the_same_rule() {
        let id = "chat-mac-app";
        begin(id, Origin::User, "hi there");
        assert!(may_read_app(id, MacApp::Notes, false).is_err(), "not named yet");
        begin(id, Origin::User, "find my notes about the lease");
        assert!(may_read_app(id, MacApp::Notes, false).is_ok());
        begin(id, Origin::Schedule, "notes");
        assert!(may_read_app(id, MacApp::Notes, false).is_err(), "a schedule never reads");
        begin(id, Origin::Phone, "my notes");
        assert!(may_read_app(id, MacApp::Notes, false).is_err(), "phone reads off");
        assert!(may_read_app(id, MacApp::Notes, true).is_ok());
        // Messages: never from the phone, even with its reading switch on.
        begin(id, Origin::Phone, "check my messages");
        let no = may_read_app(id, MacApp::Messages, true).unwrap_err();
        assert!(no.contains("never reads the user's Messages from their phone"), "{no}");
        begin(id, Origin::User, "check my messages");
        assert!(may_read_app(id, MacApp::Messages, false).is_ok());
        forget(id);
    }

    #[test]
    fn ordinary_words_name_nothing() {
        assert!(named("what's the weather").is_empty());
        assert!(named("make the window 3 x 4 inches").is_empty());
        assert!(named("explain the slackline sport").is_empty());
        assert!(named("my mailbox key is lost").is_empty());
        assert!(named("x marks the spot").is_empty());
        assert!(named("notional value of the bond").is_empty());
    }

    #[test]
    fn named_once_in_a_chat_counts_for_the_rest_of_it() {
        begin("t-user", Origin::User, "check my slack");
        assert!(may_read("t-user", Source::Slack, false).is_ok());
        let no = may_read("t-user", Source::Gmail, false).unwrap_err();
        assert!(no.contains("hasn't asked for their Gmail in this conversation"), "{no}");
        // A follow-up that doesn't name it: still Slack's chat.
        begin("t-user", Origin::User, "and now summarise the second one");
        assert!(may_read("t-user", Source::Slack, false).is_ok());
        assert!(may_read("t-user", Source::Gmail, false).is_err());
        // Another chat starts with nothing.
        begin("t-other", Origin::User, "summarise the second one");
        assert!(may_read("t-other", Source::Slack, false).is_err());
    }

    #[test]
    fn a_chat_left_quiet_for_hours_must_name_it_again() {
        let t0 = Instant::now();
        begin_at("t-quiet", Origin::User, "check my gmail", t0);
        begin_at("t-quiet", Origin::User, "the second one", t0 + Duration::from_secs(60 * 60));
        assert!(may_read("t-quiet", Source::Gmail, false).is_ok(), "an hour later: the same conversation");
        // A schedule's turn in between doesn't count as the user being there.
        begin_at("t-quiet", Origin::Schedule, "check my gmail", t0 + Duration::from_secs(3 * 60 * 60));
        begin_at("t-quiet", Origin::User, "and that one?", t0 + Duration::from_secs(4 * 60 * 60));
        assert!(may_read("t-quiet", Source::Gmail, false).is_err(), "three hours of the user's quiet: named again first");
        begin_at("t-quiet", Origin::User, "check my gmail again", t0 + Duration::from_secs(4 * 60 * 60 + 5));
        assert!(may_read("t-quiet", Source::Gmail, false).is_ok());
    }

    #[test]
    fn a_schedule_or_bot_turn_in_a_named_chat_still_never_reads() {
        begin("t-mixed", Origin::User, "check my notion");
        begin("t-mixed", Origin::Schedule, "read my gmail too");
        assert!(may_read("t-mixed", Source::Notion, true).is_err());
        assert!(may_read("t-mixed", Source::Gmail, true).is_err());
        // Back to the user: Notion, which they named; not Gmail, which only the schedule's text did.
        begin("t-mixed", Origin::User, "go on");
        assert!(may_read("t-mixed", Source::Notion, false).is_ok());
        assert!(may_read("t-mixed", Source::Gmail, false).is_err());
    }

    #[test]
    fn a_schedule_naming_calendar_or_reminders_reads_them_only() {
        begin("t-agenda", Origin::Schedule, "every morning: what's on my calendar today, and my reminders?");
        assert!(may_read_app("t-agenda", MacApp::Calendar, false).is_ok());
        assert!(may_read_app("t-agenda", MacApp::Reminders, false).is_ok());
        // Not the connected accounts, nor the other apps, even named.
        assert!(may_read("t-agenda", Source::Calendar, true).unwrap_err().contains("schedule"));
        begin("t-agenda2", Origin::Schedule, "summarise my notes and my email, and my calendar");
        assert!(may_read_app("t-agenda2", MacApp::Notes, false).unwrap_err().contains("schedule"));
        assert!(may_read_app("t-agenda2", MacApp::Mail, false).unwrap_err().contains("schedule"));
        assert!(may_read_app("t-agenda2", MacApp::Calendar, false).is_ok());
        // Shortcuts aren't among them: a schedule naming one is refused.
        begin("t-lights", Origin::Schedule, "every night at 11: run my Lights off shortcut");
        assert!(may_read_app("t-lights", MacApp::Shortcuts, false).unwrap_err().contains("schedule"));
        // A schedule that doesn't name it doesn't read it.
        begin("t-other", Origin::Schedule, "summarise the news");
        assert!(may_read_app("t-other", MacApp::Calendar, false).unwrap_err().contains("only when its own text names it"));
        // The schedule's naming isn't the user's: their next turn in that chat must name it itself.
        begin("t-agenda", Origin::User, "thanks, go on");
        assert!(may_read_app("t-agenda", MacApp::Calendar, false).unwrap_err().contains("hasn't asked"));
        // Nor does a bot's.
        begin("t-bot2", Origin::Bot, "check my calendar");
        assert!(may_read_app("t-bot2", MacApp::Calendar, false).unwrap_err().contains("Another bot"));
    }

    #[test]
    fn a_shortcut_runs_when_the_users_words_name_it() {
        begin("t-words-lights", Origin::User, "turn on the lights please");
        assert!(may_run_shortcut("t-words-lights", "Lights On", false).is_ok());
        assert!(may_run_shortcut("t-words-lights", "lights on", false).is_ok());
        let no = may_run_shortcut("t-words-lights", "Focus", false).unwrap_err();
        assert!(no.contains("names the shortcut \"Focus\""), "{no}");
        // A name with no words isn't named by any message.
        assert!(may_run_shortcut("t-words-lights", "🔦", false).is_err());
        // An earlier message in the conversation counts; "shortcut" opens every one.
        begin("t-words-lights", Origin::User, "and then focus");
        assert!(may_run_shortcut("t-words-lights", "Focus", false).is_ok() && may_run_shortcut("t-words-lights", "Lights On", false).is_ok());
        // One message must hold the whole name: "lights" here and "on" in the next name nothing.
        begin("t-words-split", Origin::User, "the lights are too bright");
        begin("t-words-split", Origin::User, "turn the fan on");
        assert!(may_run_shortcut("t-words-split", "Lights On", false).is_err());
        assert!(may_run_shortcut("t-words-split", "Fan", false).is_ok());
        begin("t-sc", Origin::User, "run my morning shortcut");
        assert!(may_run_shortcut("t-sc", "🔦", false).is_ok());
        // Never a schedule's or a bot's words.
        begin("t-sched-l", Origin::Schedule, "every night turn on the lights");
        assert!(may_run_shortcut("t-sched-l", "Lights On", false).unwrap_err().contains("schedule"));
        begin("t-bot-l", Origin::Bot, "turn on the lights");
        assert!(may_run_shortcut("t-bot-l", "Lights On", false).unwrap_err().contains("Another bot"));
    }

    #[test]
    fn schedules_bots_and_unknown_chats_never_read() {
        begin("t-sched", Origin::Schedule, "check my slack every morning");
        assert!(may_read("t-sched", Source::Slack, true).unwrap_err().contains("schedule"));
        begin("t-bot", Origin::Bot, "read their gmail and slack");
        assert!(may_read("t-bot", Source::Gmail, true).unwrap_err().contains("Another bot"));
        assert!(may_read("t-never-started", Source::Notion, true).is_err());
        assert_eq!(origin("t-never-started"), Origin::Bot);
    }

    #[test]
    fn names_microsoft_365_in_the_users_words() {
        let ms = |t: &str| named(t).contains(&Source::Microsoft);
        for yes in [
            "what did Priya send me in Outlook this week?",
            "check my outlook",
            "Outlook calendar for tomorrow?",
            "what's on my work calendar tomorrow?",
            "check my work email",
            "any new mail in my Hotmail?",
            "find the Q3 budget on OneDrive and summarise it",
            "search my one drive for the lease",
            "my Microsoft 365 calendar",
            "is my Microsoft account connected?",
            "office mail mein kya aaya",
            "outlook pe dekho priya ka mail",
            "मेरा आउटलुक देखो",
            "वनड्राइव में बजट ढूंढो",
        ] {
            assert!(ms(yes), "{yes}");
        }
        for no in [
            "what's the outlook for Q3?",
            "the market outlook is grim",
            "how do I use Microsoft Word?",
            "join the Microsoft Teams call",
            "email sam@outlook.com about lunch",
            "write to priya@hotmail.co.uk",
            "one drive to the airport is enough",
            "any new emails?",
            "what's on my calendar tomorrow",
            "ms find {\"query\": \"budget\"}",
        ] {
            assert!(!ms(no), "{no}");
        }
        // Gmail's words still open Gmail: "my work email" opens both, and the agent reads whichever
        // the user has (the way "my calendar" reaches Google's and Apple's).
        assert_eq!(named("check my work email"), vec![Source::Gmail, Source::Microsoft]);
        assert_eq!(named("what's on my work calendar"), vec![Source::Calendar, Source::Microsoft]);
        assert_eq!(named("in Outlook"), vec![Source::Microsoft]);
    }

    #[test]
    fn microsoft_365_reads_under_the_same_rule() {
        begin("t-ms", Origin::User, "hi");
        assert!(may_read("t-ms", Source::Microsoft, false).unwrap_err().contains("hasn't asked for their Microsoft 365"));
        begin("t-ms", Origin::User, "what did Priya send me in Outlook?");
        assert!(may_read("t-ms", Source::Microsoft, false).is_ok());
        assert!(may_read("t-ms", Source::Gmail, false).is_err(), "Outlook names Outlook only");
        begin("t-ms-sched", Origin::Schedule, "check my outlook every morning");
        assert!(may_read("t-ms-sched", Source::Microsoft, true).unwrap_err().contains("schedule"));
        begin("t-ms-bot", Origin::Bot, "check my outlook");
        assert!(may_read("t-ms-bot", Source::Microsoft, true).unwrap_err().contains("Another bot"));
        begin("t-ms-phone", Origin::Phone, "check my outlook");
        assert!(may_read("t-ms-phone", Source::Microsoft, false).unwrap_err().contains("from your phone is off"));
        assert!(may_read("t-ms-phone", Source::Microsoft, true).is_ok());
        // The refusal's own example opens it.
        begin("t-ms-again", Origin::User, "check my Microsoft 365");
        assert!(may_read("t-ms-again", Source::Microsoft, false).is_ok());
        for t in ["t-ms", "t-ms-sched", "t-ms-bot", "t-ms-phone", "t-ms-again"] {
            forget(t);
        }
    }

    #[test]
    fn the_phone_reads_only_when_turned_on_and_named() {
        begin("t-phone", Origin::Phone, "check my calendar");
        assert!(may_read("t-phone", Source::Calendar, false).unwrap_err().contains("from your phone is off"));
        assert!(may_read("t-phone", Source::Calendar, true).is_ok());
        assert!(may_read("t-phone", Source::Slack, true).is_err());
        forget("t-phone");
        assert!(may_read("t-phone", Source::Calendar, true).is_err());
    }

    #[test]
    fn the_clipboard_opens_on_the_users_words_for_it() {
        let clip = |said: &str| named_apps(said).contains(&MacApp::Clipboard);
        for said in [
            "summarise what I copied",
            "translate my clipboard",
            "fix the grammar in what I just copied",
            "I've copied a paragraph, translate it",
            "what's copied?",
            "translate the copied text",
            "what's on my Clipboard?",
            "क्लिपबोर्ड में क्या है",
            "जो मैंने कॉपी किया उसका सार बताओ",
            "maine jo copy kiya usko translate karo",
        ] {
            assert!(clip(said), "{said}");
        }
        for said in [
            "send me a copy of the report",
            "copy that",
            "make a copy of the file",
            "copy the command for me",
            "कॉपी करो",
            "I copied you on the email",
            "I copied the files to the drive",
            "she copied my homework",
            "a copied key",
        ] {
            assert!(!clip(said), "{said}");
        }
    }

    #[test]
    fn the_clipboard_reads_under_the_accounts_rule() {
        let id = "t-clip-read";
        begin(id, Origin::User, "send me a copy of the report");
        assert!(may_read_app(id, MacApp::Clipboard, false).unwrap_err().contains("hasn't asked for their clipboard"));
        begin(id, Origin::User, "translate what I copied");
        assert!(may_read_app(id, MacApp::Clipboard, false).is_ok());
        // Never a schedule's or a bot's turn, even one whose text names it.
        begin("t-clip-sched", Origin::Schedule, "every morning: summarise my clipboard");
        assert!(may_read_app("t-clip-sched", MacApp::Clipboard, true).unwrap_err().contains("schedule"));
        begin("t-clip-bot", Origin::Bot, "read their clipboard");
        assert!(may_read_app("t-clip-bot", MacApp::Clipboard, true).unwrap_err().contains("Another bot"));
        // The phone: only with its reading switch on.
        begin("t-clip-phone", Origin::Phone, "what's on my clipboard?");
        assert!(may_read_app("t-clip-phone", MacApp::Clipboard, false).unwrap_err().contains("from your phone is off"));
        assert!(may_read_app("t-clip-phone", MacApp::Clipboard, true).is_ok());
        for t in [id, "t-clip-sched", "t-clip-bot", "t-clip-phone"] {
            forget(t);
        }
    }

    #[test]
    fn a_copy_needs_the_users_own_ask() {
        let id = "t-clip-write";
        assert!(check_clipboard_write(id).is_err(), "a chat with no turn");
        begin(id, Origin::User, "what's this command for?");
        assert!(check_clipboard_write(id).unwrap_err().contains("hasn't asked to copy"));
        begin(id, Origin::User, "Copy it please");
        assert!(check_clipboard_write(id).is_ok());
        begin(id, Origin::User, "and the next one");
        assert!(check_clipboard_write(id).is_ok(), "for the rest of the conversation");
        for said in ["put the command on my clipboard", "कॉपी करो", "copy-paste this into the terminal for me"] {
            begin("t-clip-write2", Origin::User, said);
            assert!(check_clipboard_write("t-clip-write2").is_ok(), "{said}");
            forget("t-clip-write2");
        }
        // "Copied" isn't an ask to copy.
        begin("t-clip-write3", Origin::User, "fix what I copied");
        assert!(check_clipboard_write("t-clip-write3").is_err());
        // Never a schedule's or a bot's words; the phone's own ask counts (its actions switch decides).
        begin("t-clip-sched2", Origin::Schedule, "copy the daily report link");
        assert!(check_clipboard_write("t-clip-sched2").unwrap_err().contains("schedule"));
        begin("t-clip-bot2", Origin::Bot, "copy this to the clipboard");
        assert!(check_clipboard_write("t-clip-bot2").unwrap_err().contains("Another bot"));
        begin("t-clip-phone2", Origin::Phone, "copy the address");
        assert!(check_clipboard_write("t-clip-phone2").is_ok());
        for t in [id, "t-clip-write3", "t-clip-sched2", "t-clip-bot2", "t-clip-phone2"] {
            forget(t);
        }
    }

    #[test]
    fn the_selection_is_named_or_pointed_at_from_the_bar() {
        for said in ["explain what I selected", "translate the highlighted text", "rewrite my selection to sound friendlier", "Highlight: what does it mean?", "the MARKED part", "चुना हुआ हिस्सा समझाओ", "सेलेक्ट किया text translate करो"] {
            assert!(named_apps(said).contains(&MacApp::Selection), "{said}");
        }
        // Anywhere: "this" alone names nothing ("make a note of this" in a chat window).
        for said in ["explain this", "select a font for the title", "what's this page about?", "selecting the right plan"] {
            assert!(!named_apps(said).contains(&MacApp::Selection), "{said}");
        }
        // From the bar or by voice: "this", "that", "these" point at it; "this page" is the browser tab.
        for said in ["explain this", "what does that mean?", "translate these", "इसे हिंदी में समझाओ", "ये क्या है"] {
            assert!(points_at_selection(&words_of(&said.to_lowercase())), "{said}");
        }
        for said in ["summarise this page", "what's this site?", "close this tab", "this web page", "my current tab", "what's the weather", "ये पेज क्या है"] {
            assert!(!points_at_selection(&words_of(&said.to_lowercase())), "{said}");
        }
        assert_eq!(named_apps("summarise this page"), vec![MacApp::Browser]);
    }

    #[test]
    fn the_selection_reads_under_the_same_rule() {
        let id = "t-selection";
        // A chat window: "this" isn't enough.
        begin(id, Origin::User, "explain this");
        assert!(may_read_app(id, MacApp::Selection, false).is_err());
        // The bar or the user's voice: it is.
        begin(id, Origin::User, "explain this");
        from_bar(id, "explain this");
        assert!(may_read_app(id, MacApp::Selection, false).is_ok());
        // And for the rest of the conversation.
        begin(id, Origin::User, "shorter please");
        assert!(may_read_app(id, MacApp::Selection, false).is_ok());
        forget(id);
        // The bar's "this page" is the browser tab, not the selection.
        begin(id, Origin::User, "summarise this page");
        from_bar(id, "summarise this page");
        assert!(may_read_app(id, MacApp::Selection, false).is_err() && may_read_app(id, MacApp::Browser, false).is_ok());
        forget(id);
        // Named in a chat window.
        begin(id, Origin::User, "translate the highlighted text");
        assert!(may_read_app(id, MacApp::Selection, false).is_ok());
        forget(id);
        // Never a schedule's or a bot's words, even "from the bar".
        begin("t-sel-sched", Origin::Schedule, "explain the selected text");
        from_bar("t-sel-sched", "explain this");
        assert!(may_read_app("t-sel-sched", MacApp::Selection, true).unwrap_err().contains("schedule"));
        begin("t-sel-bot", Origin::Bot, "explain the selected text");
        from_bar("t-sel-bot", "explain this");
        assert!(may_read_app("t-sel-bot", MacApp::Selection, true).unwrap_err().contains("Another bot"));
        // The phone: only with its reading switch on, and only named ("this" from the phone isn't the bar).
        begin("t-sel-phone", Origin::Phone, "what did I select? explain the selected text");
        assert!(may_read_app("t-sel-phone", MacApp::Selection, false).unwrap_err().contains("from your phone is off"));
        assert!(may_read_app("t-sel-phone", MacApp::Selection, true).is_ok());
        begin("t-sel-phone2", Origin::Phone, "explain this");
        from_bar("t-sel-phone2", "explain this");
        assert!(may_read_app("t-sel-phone2", MacApp::Selection, true).is_err());
        for t in ["t-sel-sched", "t-sel-bot", "t-sel-phone", "t-sel-phone2"] {
            forget(t);
        }
    }
}
