//! What an agent may do, decided in code. Nothing here trusts the model or the renderer.

use std::path::{Component, Path, PathBuf};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Action {
    RunCommand,
    ReadFile,
    WriteFile,
    ListFolder,
    SearchChats,
    LookScreen,
    /// Where the computer is, from the system's location services.
    FindLocation,
    /// A click, scroll or drag on the screen for the user (the app does it; macOS asks once for
    /// Accessibility).
    Click,
    /// Typing or a key or shortcut, into whatever app has the keyboard (never Hope itself).
    Type,
    /// A ring with a short label around something on the screen, to show the user where it is
    /// (teaching: tools/teach.rs). It changes nothing.
    Point,
    /// Sending or changing something in the user's connected accounts (connectors/), one each.
    SlackWrite,
    GmailWrite,
    NotionWrite,
    CalendarWrite,
    XPost,
    /// Reading the user's Apple Notes (macapps/notes.rs; macOS asks once to let Hope control Notes).
    NotesRead,
    /// Creating a note in Apple Notes. Never changing, moving or deleting one.
    NotesWrite,
    /// Reading the user's Apple Mail (macapps/mail.rs): searching and reading messages.
    MailRead,
    /// Saving a draft in Apple Mail. Never sending, deleting or moving mail.
    MailDraft,
    /// Reading the user's Messages (macapps/messages.rs; needs Full Disk Access). Off until turned on.
    MessagesRead,
    /// Reading the user's Apple Calendar (macapps/calendar.rs; macOS asks once for Calendar access).
    AppleCalendarRead,
    /// Adding an event to Apple Calendar. Never changing or deleting one, never inviting anyone.
    AppleCalendarWrite,
    /// Reading the user's Apple Reminders (macOS asks once for Reminders access).
    RemindersRead,
    /// Adding a reminder. Never changing, completing or deleting one.
    RemindersWrite,
    /// Seeing the names of the user's Apple Shortcuts (macapps/shortcuts.rs).
    ShortcutsRead,
    /// Running one of them. Asks every time (`once_only`): Hope can't see what a shortcut does.
    ShortcutsRun,
    /// The address and title of the front tab in the user's browser (macapps/browser.rs).
    BrowserRead,
    /// The text on the user's clipboard (tools/clipboard.rs; every system): only when the user's own
    /// words name it (asked.rs). Never text a password manager marked hidden.
    ClipboardRead,
    /// Putting text on the clipboard: only when the user asked to copy something (asked.rs).
    ClipboardWrite,
    /// A one-off reminder the user asked for, shown as a notification at its time (remind.rs): set,
    /// list and cancel. Any system; only in the user's own chats.
    QuickReminders,
    /// The text of a PDF, Word, PowerPoint or OpenDocument file (read_file, tools/documents.rs; every
    /// system). Its own permission, Ask by default (the user's choice, 2026-12-02: a tax return or a
    /// bank statement isn't read without a card); "Read a file" still decides text files.
    DocumentsRead,
    /// Saving or changing a draft in the user's Outlook (connectors/microsoft.rs). Never sending.
    OutlookMailWrite,
    /// Adding or changing an event in the user's Outlook calendar, with nobody invited.
    OutlookCalendarWrite,
    /// The text the user has selected in the app they're in (tools/selection.rs): every system.
    SelectionRead,
}

impl Action {
    pub const ALL: [Action; 34] = [
        Action::RunCommand,
        Action::WriteFile,
        Action::ReadFile,
        Action::ListFolder,
        Action::SearchChats,
        Action::LookScreen,
        Action::Point,
        Action::Click,
        Action::Type,
        Action::FindLocation,
        Action::SlackWrite,
        Action::GmailWrite,
        Action::NotionWrite,
        Action::CalendarWrite,
        Action::XPost,
        Action::NotesRead,
        Action::NotesWrite,
        Action::MailRead,
        Action::MailDraft,
        Action::MessagesRead,
        Action::AppleCalendarRead,
        Action::AppleCalendarWrite,
        Action::RemindersRead,
        Action::RemindersWrite,
        Action::ShortcutsRead,
        Action::ShortcutsRun,
        Action::BrowserRead,
        Action::ClipboardRead,
        Action::ClipboardWrite,
        Action::QuickReminders,
        Action::DocumentsRead,
        Action::OutlookMailWrite,
        Action::OutlookCalendarWrite,
        Action::SelectionRead,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Action::RunCommand => "run-command",
            Action::ReadFile => "read-file",
            Action::WriteFile => "write-file",
            Action::ListFolder => "list-folder",
            Action::SearchChats => "search-chats",
            Action::LookScreen => "look-screen",
            Action::FindLocation => "find-location",
            Action::Click => "click",
            Action::Type => "type",
            Action::Point => "point",
            Action::SlackWrite => "slack-write",
            Action::GmailWrite => "gmail-write",
            Action::NotionWrite => "notion-write",
            Action::CalendarWrite => "calendar-write",
            Action::XPost => "x-post",
            Action::NotesRead => "notes-read",
            Action::NotesWrite => "notes-write",
            Action::MailRead => "mail-read",
            Action::MailDraft => "mail-draft",
            Action::MessagesRead => "messages-read",
            Action::AppleCalendarRead => "apple-calendar-read",
            Action::AppleCalendarWrite => "apple-calendar-write",
            Action::RemindersRead => "reminders-read",
            Action::RemindersWrite => "reminders-write",
            Action::ShortcutsRead => "shortcuts-read",
            Action::ShortcutsRun => "shortcuts-run",
            Action::BrowserRead => "browser-read",
            Action::ClipboardRead => "clipboard-read",
            Action::ClipboardWrite => "clipboard-write",
            Action::QuickReminders => "quick-reminders",
            Action::DocumentsRead => "documents-read",
            Action::OutlookMailWrite => "outlook-mail-write",
            Action::OutlookCalendarWrite => "outlook-calendar-write",
            Action::SelectionRead => "selection-read",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Action::RunCommand => "Run a command",
            Action::ReadFile => "Read a file",
            Action::WriteFile => "Create or change a file",
            Action::ListFolder => "Look inside a folder",
            Action::SearchChats => "Search your past chats",
            Action::LookScreen => "Look at your screen",
            Action::FindLocation => "Find where you are",
            Action::Click => "Click, scroll and drag on your screen",
            Action::Type => "Type and press keys",
            Action::Point => "Point at things on your screen",
            Action::SlackWrite => "Send or change things in Slack",
            Action::GmailWrite => "Draft or change email in Gmail",
            Action::NotionWrite => "Create or change Notion pages",
            Action::CalendarWrite => "Add or change calendar events",
            Action::XPost => "Post on X",
            Action::NotesRead => "Read your notes",
            Action::NotesWrite => "Create notes",
            Action::MailRead => "Read your Mail",
            Action::MailDraft => "Draft emails in Mail",
            Action::MessagesRead => "Read your Messages",
            Action::AppleCalendarRead => "Read your Apple Calendar",
            Action::AppleCalendarWrite => "Add events to Apple Calendar",
            Action::RemindersRead => "Read your Reminders",
            Action::RemindersWrite => "Add reminders",
            Action::ShortcutsRead => "See your Shortcuts",
            Action::ShortcutsRun => "Run your Shortcuts",
            Action::BrowserRead => "Read your browser's front tab",
            Action::ClipboardRead => "Read your clipboard",
            Action::ClipboardWrite => "Copy to your clipboard",
            Action::QuickReminders => "Set reminders for you",
            Action::DocumentsRead => "Read PDFs and Word files",
            Action::OutlookMailWrite => "Draft or change email in Outlook",
            Action::OutlookCalendarWrite => "Add or change Outlook calendar events",
            Action::SelectionRead => "Read what you've selected",
        }
    }

    pub fn default_mode(self) -> Mode {
        match self {
            // The user chose Auto for commands (2026-11-16; "only risky ones ask" 2026-11-17).
            Action::RunCommand => Mode::Auto,
            Action::WriteFile => Mode::Ask,
            // The user chose looks without asking (2026-11-16, "dont ask to look my screen"). Pointing
            // at something to teach changes nothing either, so it never asks (nor in scheduled chats).
            Action::ReadFile | Action::ListFolder | Action::SearchChats | Action::LookScreen | Action::Point => Mode::Always,
            // The user asked for the exact location from the system (2026-11-17); the system asks once itself.
            Action::FindLocation => Mode::Always,
            // The user chose clicks without asking, through Hope's own tool (2026-11-18); osascript,
            // which can do far more than click, still asks under Auto.
            Action::Click => Mode::Always,
            // And typing and shortcuts without asking too (2026-11-18), though they can do whatever a
            // person at the keyboard can.
            Action::Type => Mode::Always,
            // Anything sent or changed in an account asks first (connectors/).
            Action::SlackWrite | Action::GmailWrite | Action::NotionWrite | Action::CalendarWrite | Action::XPost => Mode::Ask,
            // Notes are read like an account: only when the user names them in the chat (asked.rs).
            Action::NotesRead | Action::MailRead | Action::AppleCalendarRead | Action::RemindersRead | Action::ShortcutsRead | Action::BrowserRead => Mode::Always,
            // The text the user highlighted, read only once they point at it (asked.rs): no card.
            Action::SelectionRead => Mode::Always,
            // Every run asks (once_only): the user's choice, 2026-12-01.
            Action::ShortcutsRun => Mode::Ask,
            Action::NotesWrite | Action::MailDraft | Action::AppleCalendarWrite | Action::RemindersWrite => Mode::Ask,
            // The user chose opt-in (2026-11-30, "users may decide to enable or disable"): texts hold
            // one-time codes and bank alerts, and reading them needs Full Disk Access.
            Action::MessagesRead => Mode::Never,
            // Read like an account (only when the user names it, asked.rs), and a copy only when the
            // user asked for one: neither asks by default (2026-12-02); a copy can be set to Ask.
            Action::ClipboardRead | Action::ClipboardWrite => Mode::Always,
            // A notification at a time the user asked for, in their own chats only (remind.rs).
            Action::QuickReminders => Mode::Always,
            // A card names the file first; "for this chat" covers the rest of that chat (2026-12-02).
            Action::DocumentsRead => Mode::Ask,
            // Like Gmail's and Google Calendar's.
            Action::OutlookMailWrite | Action::OutlookCalendarWrite => Mode::Ask,
        }
    }

    /// A change in one of the user's accounts (sending, posting, editing in Slack, Gmail, Notion,
    /// Calendar, X) or Mac apps (Notes). A new bot starts without these (team.rs save).
    pub fn is_account_change(self) -> bool {
        matches!(
            self,
            Action::SlackWrite
                | Action::GmailWrite
                | Action::NotionWrite
                | Action::CalendarWrite
                | Action::XPost
                | Action::NotesWrite
                | Action::MailDraft
                | Action::AppleCalendarWrite
                | Action::RemindersWrite
                | Action::OutlookMailWrite
                | Action::OutlookCalendarWrite
        )
    }

    /// Beta (the user's choice, 2026-12-02): new, and so far tried only on test machines (CI's),
    /// not on a real computer. Permissions marks these rows "Beta". Each new feature adds its
    /// actions here; one comes off when it has been tried for real.
    pub const BETA: &'static [Action] = &[Action::ClipboardRead, Action::ClipboardWrite, Action::QuickReminders, Action::DocumentsRead, Action::OutlookMailWrite, Action::OutlookCalendarWrite, Action::SelectionRead];

    pub fn beta(self) -> bool {
        Self::BETA.contains(&self)
    }

    /// Only on macOS (the Mac's own apps): the Permissions page hides it elsewhere.
    pub fn mac_only(self) -> bool {
        matches!(
            self,
            Action::NotesRead
                | Action::NotesWrite
                | Action::MailRead
                | Action::MailDraft
                | Action::MessagesRead
                | Action::AppleCalendarRead
                | Action::AppleCalendarWrite
                | Action::RemindersRead
                | Action::RemindersWrite
                | Action::ShortcutsRead
                | Action::ShortcutsRun
                | Action::BrowserRead
        )
    }

    /// What a new bot starts without: changes in the user's accounts, their Messages, running
    /// their Shortcuts (which may do either), and their PDFs and Word files.
    pub fn new_bots_lack(self) -> bool {
        self.is_account_change() || matches!(self, Action::MessagesRead | Action::ShortcutsRun | Action::DocumentsRead)
    }

    /// Asks every time: no "Always" in Permissions and no "for this chat" on the card (the user's
    /// choice for Shortcuts, 2026-12-01: Hope can't see what one does).
    pub fn once_only(self) -> bool {
        self == Action::ShortcutsRun
    }

    /// Whether this system has the tools that use it (a bot's instructions name only those).
    pub fn offered(self) -> bool {
        !self.mac_only() || crate::macapps::available()
    }

    pub fn from_key(k: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|a| a.key() == k)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Always,
    Ask,
    Never,
    /// Commands only: runs a command with nothing risky in it (`lookonly.rs`), asks for the rest.
    Auto,
}

impl Mode {
    pub fn key(self) -> &'static str {
        match self {
            Mode::Always => "always",
            Mode::Ask => "ask",
            Mode::Never => "never",
            Mode::Auto => "auto",
        }
    }

    pub fn from_key(k: &str) -> Option<Self> {
        match k {
            "always" => Some(Mode::Always),
            "ask" => Some(Mode::Ask),
            "never" => Some(Mode::Never),
            "auto" => Some(Mode::Auto),
            _ => None,
        }
    }
}

pub fn home() -> Option<PathBuf> {
    dirs::home_dir().map(|h| std::fs::canonicalize(&h).unwrap_or(h))
}

/// Turns what the agent typed into one real path: `~` expanded, relative to the chat's
/// folder, `.`/`..` removed and symlinks in the existing part resolved.
pub fn resolve(raw: &str, cwd: &Path) -> PathBuf {
    let raw = raw.trim();
    let p = if raw == "~" {
        home().unwrap_or_else(|| PathBuf::from(raw))
    } else if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        home().map(|h| h.join(rest)).unwrap_or_else(|| PathBuf::from(raw))
    } else {
        PathBuf::from(raw)
    };
    let p = if p.is_absolute() { p } else { cwd.join(p) };
    normalize(&p)
}

fn normalize(p: &Path) -> PathBuf {
    let mut lexical = PathBuf::new();
    for c in p.components() {
        match c {
            Component::ParentDir => {
                lexical.pop();
            }
            Component::CurDir => {}
            other => lexical.push(other.as_os_str()),
        }
    }
    let mut existing = lexical.clone();
    let mut tail = Vec::new();
    while !existing.exists() {
        match existing.file_name() {
            Some(n) => {
                tail.push(n.to_owned());
                existing.pop();
            }
            None => break,
        }
    }
    let mut base = std::fs::canonicalize(&existing).unwrap_or(existing);
    for n in tail.iter().rev() {
        base.push(n);
    }
    base
}

const PRIVATE_DIRS: &[&str] = &[
    ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".password-store", ".1password",
];

const CREDENTIAL_FILES: &[&str] = &[".netrc", ".npmrc", ".pypirc", ".git-credentials", ".pgpass"];

/// Places no agent tool may touch, on any OS, whatever the settings say.
const PROTECTED_UNDER_HOME: &[&str] = &[
    "library/keychains",
    "library/cookies",
    "library/messages",
    "library/mail",
    // Apple Notes' own store: notes are read through the Notes tools (macapps/), under their rule.
    "library/group containers/group.com.apple.notes",
    "library/containers/com.apple.notes",
    // Calendar's and Reminders' stores: read through their tools (macapps/calendar.rs), under their rule.
    "library/calendars",
    "library/reminders",
    "library/group containers/group.com.apple.calendar",
    "library/group containers/group.com.apple.reminders",
    // Shortcuts' own store: what each shortcut does, and what it was given.
    "library/shortcuts",
    "library/group containers/group.com.apple.shortcuts",
    // iPhone and iPad backups (their messages, photos and more).
    "library/application support/mobilesync",
    "library/application support/com.apple.tcc",
    "library/application support/google/chrome",
    "library/application support/bravesoftware",
    "library/application support/microsoft edge",
    "library/application support/firefox",
    ".config/gh",
    ".config/google-chrome",
    ".config/chromium",
    ".config/bravesoftware",
    ".mozilla",
    ".local/share/keyrings",
    "appdata/roaming/microsoft/credentials",
    "appdata/local/microsoft/credentials",
    "appdata/roaming/microsoft/protect",
    "appdata/local/google/chrome/user data",
    "appdata/local/microsoft/edge/user data",
    "appdata/roaming/mozilla",
    // Outlook's own copies of mail and calendars on this computer (macOS; Windows' classic and new
    // Outlook): read through the Microsoft 365 tools (connectors/microsoft.rs), under their rule.
    "library/group containers/ubf8t346g9.office/outlook",
    "appdata/local/microsoft/outlook",
    "appdata/local/microsoft/olk",
];

/// With Full Disk Access (Messages search needs it: macapps/messages.rs), every app's private data
/// too: Apple's and others' (Messages, Safari, WhatsApp, Telegram…). macOS keeps these from an app
/// without the grant; with it, this list is the only thing between a command or a file tool and
/// them. Without the grant they stay as macOS has them (the user's choice, 2026-12-01: most app
/// folders aren't private, and some hold the user's documents). Derived from what macOS refuses a
/// process without the grant on a real Mac (226 folders, 2026-12-01), plus Calendars and Reminders.
const WITH_FULL_DISK: &[&str] = &[
    "library/containers",
    "library/group containers",
    "library/daemon containers",
    "library/containermanager",
    "library/safari",
    "library/accounts",
    "library/applemediaservices",
    "library/autosave information",
    "library/biome",
    "library/calendars",
    "library/reminders",
    "library/corefollowup",
    "library/donotdisturb",
    "library/duetexpertcenter",
    "library/homekit",
    "library/identityservices",
    "library/intelligenceplatform",
    "library/personalizationportrait",
    "library/sharing",
    "library/shortcuts",
    "library/statuskit",
    "library/suggestions",
    "library/trial",
    "library/weather",
    "library/com.apple.aiml.instrumentation",
    "library/metadata/corespotlight",
    "library/application support/addressbook",
    "library/application support/callhistorydb",
    "library/application support/callhistorytransactions",
    "library/application support/clouddocs",
    "library/application support/facetime",
    "library/application support/fileprovider",
    "library/application support/knowledge",
    "library/application support/com.apple.sharedfilelist",
    "library/application support/differentialprivacy",
    "library/application support/discord",
    "library/application support/com.apple.launchservicestemplateapp.dv",
];

/// Whether Hope has Full Disk Access (macOS), looked at again after 30 s: a folder macOS keeps
/// from apps without it opens. Never elsewhere.
pub fn full_disk() -> bool {
    #[cfg(test)]
    if let Some(v) = FULL_DISK_TEST.with(|c| c.get()) {
        return v;
    }
    if !cfg!(target_os = "macos") {
        return false;
    }
    static SEEN: std::sync::Mutex<Option<(std::time::Instant, bool)>> = std::sync::Mutex::new(None);
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, v)) = *seen {
        if at.elapsed() < std::time::Duration::from_secs(30) {
            return v;
        }
    }
    let v = full_disk_now();
    *seen = Some((std::time::Instant::now(), v));
    v
}

fn full_disk_now() -> bool {
    let Some(home) = home() else { return true };
    for p in ["Library/Application Support/com.apple.TCC", "Library/Safari", "Library/Mail", "Library/Messages", "Library/Biome"] {
        match std::fs::read_dir(home.join(p)) {
            Ok(_) => return true,
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => return false,
            Err(_) => continue,
        }
    }
    // Nothing there to tell by: the wide list (the safe side).
    true
}

#[cfg(test)]
thread_local! {
    static FULL_DISK_TEST: std::cell::Cell<Option<bool>> = const { std::cell::Cell::new(None) };
}

/// Tests: as if Hope had Full Disk Access, or not (this thread only).
#[cfg(test)]
pub fn pretend_full_disk(v: Option<bool>) {
    FULL_DISK_TEST.with(|c| c.set(v));
}

/// The data folder's names before the app was called Hope.
pub const OLD_NAMES: [&str; 2] = ["Dunebot", "Deskmate"];

/// Why `path` is off limits, or None. `path` must come from [`resolve`].
pub fn denied(path: &Path, data_dir: &Path) -> Option<String> {
    let data = std::fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_path_buf());
    for d in [&data, &data_dir.to_path_buf()] {
        // Chats' own work folders (workspaces/<chat>) live in the data folder; the rest is Hope's.
        let ws = d.join("workspaces");
        if path.starts_with(d) && !(path.starts_with(&ws) && path != ws) {
            return Some("Hope's own settings and approvals".into());
        }
    }
    // The folders from before the renames ("Deskmate", then "Dunebot" until 2026-12-09), if any is left
    // next to it: the old app's chats, settings and locked keys.
    for d in [&data, &data_dir.to_path_buf()] {
        for name in OLD_NAMES {
            if let Some(old) = d.parent().map(|p| p.join(name)) {
                let real = std::fs::canonicalize(&old).unwrap_or_else(|_| old.clone());
                if path.starts_with(&old) || path.starts_with(&real) {
                    return Some("Hope's own settings and approvals (from before it was renamed)".into());
                }
            }
        }
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if name == ".env" || name.starts_with(".env.") {
        return Some("a secrets file (.env)".into());
    }
    if CREDENTIAL_FILES.contains(&name.as_str()) {
        return Some(format!("a credentials file ({name})"));
    }
    for c in path.components() {
        if let Component::Normal(s) = c {
            let s = s.to_string_lossy().to_lowercase();
            if PRIVATE_DIRS.contains(&s.as_str()) {
                return Some(format!("a private folder ({s})"));
            }
        }
    }
    if let Some(home) = home() {
        if let Ok(rel) = path.strip_prefix(&home) {
            let rel = rel.to_string_lossy().replace('\\', "/").to_lowercase();
            let wide: &[&str] = if rel.starts_with("library/") && full_disk() { WITH_FULL_DISK } else { &[] };
            for pre in PROTECTED_UNDER_HOME.iter().chain(wide) {
                if rel == *pre || rel.starts_with(&format!("{pre}/")) {
                    return Some(format!("a protected location (~/{pre})"));
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_and_blocks_private_places() {
        let data = std::env::temp_dir().join("hope-test-data");
        let home = home().unwrap();
        let cwd = home.join("somewhere");
        assert_eq!(resolve("~/notes.txt", &cwd), home.join("notes.txt"));
        assert!(denied(&resolve("~/.ssh/id_ed25519", &cwd), &data).is_some());
        assert!(denied(&resolve("project/.env", &cwd), &data).is_some());
        assert!(denied(&resolve("project/.env.local", &cwd), &data).is_some());
        assert!(denied(&resolve("~/Library/Keychains/login.keychain-db", &cwd), &data).is_some());
        assert!(denied(&resolve("../../../../../../.aws/credentials", &cwd), &data).is_some());
        assert!(denied(&data.join("hope.db"), &data).is_some());
        // A folder left from before the rename, next to the data folder.
        assert!(denied(&data.parent().unwrap().join("Dunebot").join("dunebot.db"), &data).is_some());
        assert!(denied(&data.parent().unwrap().join("Dunebot").join("connector-gmail.bin"), &data).is_some());
        assert!(denied(&data.parent().unwrap().join("Dunebottle").join("x.txt"), &data).is_none());
        assert!(denied(&data.join("journal/x/1-a.txt"), &data).is_some());
        assert!(denied(&data.join("workspaces"), &data).is_some());
        assert!(denied(&data.join("workspaces/abc/notes.md"), &data).is_none());
        assert!(denied(&resolve("~/Documents/report.md", &cwd), &data).is_none());
        assert!(denied(&resolve("src/env.rs", &cwd), &data).is_none());
        // Outlook's own copies of mail: through the Microsoft 365 tools only.
        assert!(denied(&resolve("~/Library/Group Containers/UBF8T346G9.Office/Outlook/Outlook 15 Profiles/Main Profile/Data/x.olk15Message", &cwd), &data).is_some());
        assert!(denied(&resolve("~/AppData/Local/Microsoft/Outlook/me@outlook.com.ost", &cwd), &data).is_some());
        assert!(denied(&resolve("~/OneDrive/Q3 budget.xlsx", &cwd), &data).is_none(), "the user's own files stay theirs to share");
    }

    #[test]
    fn data_folder_blocked_in_any_letter_case() {
        // On a case-insensitive disk (macOS, Windows) another spelling reaches the same folder.
        let data = std::env::temp_dir().join(format!("HopeCaseTest{}", std::process::id()));
        std::fs::create_dir_all(data.join("history")).unwrap();
        std::fs::write(data.join("hope.db"), b"").unwrap();
        let lower = PathBuf::from(data.to_string_lossy().to_lowercase());
        if lower.exists() {
            for p in [lower.join("hope.db"), lower.join("HISTORY").join("new.mdx"), lower.join("NewDir").join("x.txt")] {
                assert!(denied(&resolve(&p.to_string_lossy(), Path::new("/")), &data).is_some(), "{p:?} got through");
            }
        }
        let _ = std::fs::remove_dir_all(&data);
    }

    #[cfg(windows)]
    #[test]
    fn windows_paths_reach_the_same_rules() {
        let data = std::env::temp_dir().join(format!("HopeWinTest{}", std::process::id()));
        let cwd = data.join("workspaces").join("abc");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::write(data.join("hope.db"), b"").unwrap();
        let upper = data.to_string_lossy().to_uppercase();
        for raw in [r"..\..\hope.db".to_string(), "../../hope.db".to_string(), format!(r"{upper}\HOPE.DB"), upper.replace('\\', "/") + "/history/x.mdx"] {
            assert!(denied(&resolve(&raw, &cwd), &data).is_some(), "{raw} got through");
        }
        assert!(denied(&resolve(r"~\.ssh\id_ed25519", &cwd), &data).is_some());
        assert!(denied(&resolve(r"notes.md", &cwd), &data).is_none());
        let _ = std::fs::remove_dir_all(&data);
    }

    #[test]
    fn dotdot_cannot_escape_lexically() {
        let cwd = PathBuf::from("/tmp/a/b");
        let p = resolve("../../../etc/hosts", &cwd);
        assert!(!p.to_string_lossy().contains(".."));
    }
}

