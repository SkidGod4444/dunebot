<img src="assets/icon/dunebot.svg" width="128" height="128" alt="Dune Bot's icon: a white kitten on a black tile">

# Dune Bot

An assistant for your own computer. Ask it something from a small bar, or hold a key and talk. A
coding agent you already use (Claude Code, Codex, Cursor, OpenCode, Grok or Antigravity) does the
work on your computer, not in a cloud box, and the answer appears in a small card by your pointer
and is read aloud. Every action goes through one gate that asks you first when it's risky.

**[Download the latest release](https://github.com/SkidGod4444/dunebot/releases/latest)** for macOS
(Apple Silicon or Intel), Windows or Linux.

## Install

| System | Download | Install |
|---|---|---|
| macOS, Apple Silicon | `Dunebot-<version>-mac-arm64.zip` | Unzip, move `Dunebot.app` to Applications, open it. Signed and notarized by Apple. |
| macOS, Intel | `Dunebot-<version>-mac-x64.zip` | The same; macOS 13 or later. |
| Windows, x64 | `Dunebot-<version>-windows-x64.zip` | Unzip anywhere, run `Dunebot.exe`. It isn't code-signed yet: if SmartScreen warns, click **More info**, then **Run anyway**. |
| Linux, x64 | `Dunebot-<version>-linux-x64.tar.gz` | `tar -xzf` it, then run `Dunebot-linux-x64/dunebot`. |

Each download has a `.sha256` checksum next to it. Once a day Dune Bot asks GitHub whether a newer
version is out, and says so in the menu bar (the tray) and once as a notification. It never
downloads or installs one by itself: get new versions from the
[releases page](https://github.com/SkidGod4444/dunebot/releases). Settings › Updates turns the check off.

**You need** one of these: a coding agent installed and signed in (Claude Code, Codex, Cursor,
OpenCode, Grok or Antigravity; codemax, which runs them, is included in every download), or your own
Anthropic or OpenAI API key, saved in Settings › AI. With a key, pick **Claude (your API key)** or
**OpenAI (your API key)** as the chat's agent: Dune Bot runs that agent itself, nothing else to install.

**First launch:** Dune Bot has no main window. It sits in the menu bar (the tray on Windows and
Linux; on macOS it's in the Dock and ⌘-Tab only while its chats window or setup is open), and a setup window asks once for what it uses: the microphone (then checks that sound
really arrives), notifications, your Desktop, Documents and Downloads folders, the speech model
download and, last, Screen Recording (macOS answers that one in System Settings, then asks to
reopen Dune Bot). It never asks for Input Monitoring; Accessibility only the first time an agent
uses the mouse or keyboard for you, or you dictate; control of Notes or Mail, and access to Calendar
or Reminders, only the first time you ask about them; Full Disk Access only if you turn on reading your Messages (you give it yourself). Reopen setup from the menu bar: **Set up Dune Bot…**.

## Use it

- **Ask.** macOS: tap **⌥⌘** (both together, then let go) to open the bar; type and press Enter.
  Windows and Linux: **Ctrl+Alt+Space** (the tray menu shows the fallback if it's taken:
  Alt+Shift+Space or Ctrl+Shift+Space).
- **Talk.** macOS: **hold ⌥⌘**. "Listening…" appears beside the pointer, and what you said is sent
  when you let go. Everywhere: hold the bar's mic button. On macOS the keys are read from the
  modifier-key state only, so Dune Bot needs no Input Monitoring permission and never sees what you
  type; ⌥⌘ followed by another key or a click (⌥⌘Esc, ⌥⌘D, …) is ignored. If another app wants the
  same keys, pick ⌃⌥, ⌃⌘ or Right ⌘ alone instead (Settings › Keys, or Keys in the menu bar).
- **Dictate.** **Hold Right ⌥** (macOS) or **Right Ctrl** (Windows, Linux on X11) on its own and
  talk; let go, and what you said is typed where your text cursor is, in any app, like the system's
  dictation, in English whatever you speak (Hindi said, English typed; with Sarvam). It isn't sent to
  an agent and nothing is read aloud. The key is read from the keyboard's state, never by watching
  keystrokes (macOS: as ⌥⌘, no Input Monitoring; Windows: GetAsyncKeyState; X11: XQueryKeymap), and
  other keys are only looked at, for whether one is down, while a modifier is held. Another key or a
  click while you hold it cancels, so shortcuts and special characters still work. **No right-hand
  key on your keyboard?** Pick **Ctrl twice** (⌃ twice on macOS) in Settings › Keys or the menu bar's
  Keys › Dictation key: tap Ctrl, then press it again within 0.4 s and hold it while you talk. Either
  Ctrl counts; a Ctrl held without the tap, a slow second press, or another key between does nothing.
  On macOS, Apple's own Dictation can be set to Control pressed twice too: when it's on, Settings says
  so, and changing its shortcut (System Settings › Keyboard › Dictation) keeps them apart.
  Right Alt isn't used on Windows and Linux: let go on its own it opens apps' menu bars, and it is
  AltGr on many layouts. The words go in at once on macOS and Windows (up to 20 characters a key event) and about
  30 characters a second on Linux (a key each, held as IBus needs to keep them in order). Typing goes through the same checks as an agent's (never into Dune
  Bot itself; never into an app run as administrator on Windows; Accessibility asked the first time on
  macOS). Turn it off in Settings › Keys, or in the menu bar. Wayland doesn't let apps see which
  keys are held, so on GNOME dictation gets a shortcut of its own in GNOME's settings (Super+Alt+D
  unless taken, added in setup on its own yes): press it and talk, press it again, and the words are
  typed a moment later, once its keys are up. The stop key calls off a dictation that's listening.
  Other Wayland desktops: not yet.
- **Answers at once, works after.** When a request needs work, the agent first says what it's doing
  ("Sure, checking the weather where you are."). The card shows that line and reads it aloud right
  away while the work goes on, then reads the answer after it.
- **Talks like a person, not a log.** The card and the chats show what you said, the answers, and
  cards that need your OK, never the agent's steps. **Activity** lists every step. When a step
  failed, **Teach a fix** under that answer saves what the agent should do next time.
- **The answer card** sits beside the pointer and follows it while Dune Bot listens, works and reads
  the answer, never under the pointer and always on the screen. It holds still while a card waits
  for your OK and as soon as you move toward it, so you can scroll or click it. Point at it to keep
  it, close it or open the chat. **Show last answer** (menu bar, or ↑ in the empty bar) brings the
  last one back.
- **Ask again mid-answer.** Said while an answer is still coming, a question waits on the card as
  "Next: …" and is asked by itself once that answer has been read. Questions from the bar continue
  one chat; after a quiet minute, "+" in the bar, or picking another agent, the next one starts a
  new chat.
- **Where the bar opens:** bottom centre by default; menu bar › **Open the bar** picks top centre or
  next to the pointer.
- **Light or dark:** dark by default; **Light**, or **Match the system** (switches with your
  computer), in Settings › Look or menu bar › **Theme**. Every window follows at once: the bar, the
  answer card, setup and the chats.
- **Chats & activity…** in the menu bar opens the full history window. When an agent needs your OK
  in a chat you didn't ask from the bar, the card appears in the screen's top corner and a
  notification says so.
- **Settings** (bottom of that window's sidebar, **Settings…** in the menu bar, or ⌘, / Ctrl+,):
  the look, keys and dictation, voice, and updates. **Permissions**, beside it, keeps everything about what
  may be done: each action, your connected accounts, your phone, your bots, and what's off limits.

### What agents may do

Agents act only through Dune Bot's tools. Each has a setting in **Permissions**: Auto (commands
only), Ask, Always or Never.

| Action | Default |
|---|---|
| Run a command | **Auto**: runs without asking unless something in it is risky |
| Create or change a file | **Ask** |
| Read a file, look inside a folder, search your past chats | **Always** |
| Look at your screen | **Always** (macOS asks once for Screen Recording) |
| Find where you are | **Always** (the system asks once: macOS Location Services, Windows' location setting, the Linux desktop's box) |
| Click, scroll and drag on your screen | **Always** (macOS asks once for Accessibility; Linux: X11, or on Wayland through the desktop's box, asked once; tried on GNOME) |
| Type and press keys | **Always** (the same Accessibility switch on macOS; Linux: X11, or Wayland as above) |

What Auto counts as risky, and the limits nothing can lift, are under [Safety](#safety).

## Voice

Out of the box, voice runs on your computer: speech becomes text with whisper.cpp (English
`small.en`, 190 MB, downloaded once during setup and checked against its SHA-256), and answers are
read with your system's voice. A recording stops itself after 60 s.

**With your own [Sarvam AI](https://www.sarvam.ai) key** (Settings › Voice), what you say becomes
text with `saaras:v4`: English, Hindi and other Indian languages, mixed too. Recordings over 29 s go
in parts cut at a quiet moment. Answers are read aloud with `bulbul:v4-flash` in Hindi, Bengali,
Tamil, Telugu, Gujarati, Kannada, Malayalam, Marathi, Punjabi and Odia. Each language is picked from
the answer's script (Marathi when that's what you last spoke). Hindi written in Latin letters is read
as Hindi too.

**Add a [Deepgram](https://deepgram.com) key too**, and English answers are read in an American voice
(Aura-2 `aura-2-thalia-en`). Answers in Indian languages stay with Sarvam.

**Ask in Hindi or Hinglish** and the answer is written in English, then read aloud in Hinglish:
each sentence goes through Sarvam's translator (`mayura:v1`) and Sarvam's Hindi voice reads it.

**Reading aloud streams:** each sentence is sent the moment it's complete, so the first sound comes
about 0.3–0.4 s after a sentence, or about 2.2 s for Hinglish. If streaming fails, sentences are
fetched whole; if Sarvam doesn't answer, the system voice reads instead.

**What leaves your computer:** with a Sarvam key, your recording goes to Sarvam. With a Sarvam or
Deepgram key, the words of each answer read aloud go to that service. Silence and a blocked mic are
caught before anything is sent, and Dune Bot saves no audio. Each key is locked with Electron's
`safeStorage` (the macOS Keychain, Windows DPAPI or the Linux secret store; Linux without one won't
keep it). It's unlocked only when voice needs it and handed to the core over its stdin: never an
environment variable, command line, page or log line. **Settings › Voice › This computer** keeps
voice local even with keys saved.

## Your data

- **Where:** macOS `~/Library/Application Support/Dunebot`, Windows `%APPDATA%\Dunebot`, Linux
  `~/.local/share/Dunebot` (settings in `~/.config/Dunebot`). Nothing is stored in the cloud by Dune
  Bot itself.
- **What goes out:** what you ask, and what the agent reads, sees or finds for you, go to the agent
  you picked and from there to its provider (Claude Code to Anthropic, Codex to OpenAI, and so on):
  that includes notes, mail, messages, calendar events and reminders it reads when you ask. With
  your own API key (Settings › AI), the same goes straight to Anthropic or OpenAI, on your account:
  Dune Bot's instructions, the chat, and what its tools return, pictures of your screen included.
  The keys are locked by the system's keychain and go only to the agent Dune Bot starts for the chat,
  never to the core, a window or the log.
  Voice services are covered under [Voice](#voice). Once a day Dune Bot itself asks GitHub
  (api.github.com) for its newest version number; the request carries nothing about you beyond your
  internet address. Settings › Updates › Off sends nothing.
- **Chats** are kept in a database and exported as one MDX file per chat in `history/`. A new chat's
  first message goes to the agent with a short record of your chats from the past day (no tool
  output, at most about 4,000 characters), so a follow-up in a fresh chat still knows what you meant.
  Agents can also search past chats (`search_chats`, read-only, never tool output).
- **Uninstall:** quit Dune Bot from the menu bar, delete the app, then delete the data folder above.

## Safety

- **Beta:** a row marked "Beta" in Permissions (or Settings) is new, and so far tried only on test
  machines (CI's Windows, macOS and Linux), not on a real computer. The mark comes off once it has
  been (`Action::BETA` in `core/src/policy.rs`; `ui/src/Beta.tsx`).
- **Auto / Ask / Always / Never** per action, set in Permissions. **Auto** (commands only) runs a
  command without asking unless something in it is risky (`core/src/lookonly.rs`, parsed, never a
  guess): deleting, moving or saving files, admin, shells and interpreters, other apps, the screen,
  speakers, mic or clipboard, network beyond a plain fetch shown on screen (curl/wget uploads, data,
  other methods, saving), changing git, installs and builds, other agents, system settings. Those
  ask, and the card says why ("Asking because rm changes, moves, saves or deletes files"). Home-wide
  walks, `~/Library`, other disks, variables, private files, `/proc`, jq reading `env`, and Dune Bot's
  own data always ask. What runs unasked gets a clean environment (PATH, HOME, locale). Pattern
  matching can miss a disguised command, and a plain fetch can carry text in its address. On Windows
  Auto always asks. Scheduled chats always ask.
- **The file tools never touch,** whatever the settings: SSH/GPG keys, cloud and package logins,
  keychains, browser profiles, Messages, Mail, Notes, Calendar, Reminders and Shortcuts data, iPhone backups, `.env` files, Dune
  Bot's own data; and while Dune Bot has Full Disk Access, every app's data folder (Safari, chat
  apps, every app's container). A command
  you allow runs with your full access and can reach these; the card shows it first.
- **PDF and Word files** (`read_file`, `core/src/tools/documents.rs`; beta: tried only on test
  machines so far) have their own permission, "Read PDFs and Word files", **Ask** by default: a card
  names the file, its kind and the pages asked for (never its text) before anything is read, and
  "for this chat" covers the rest of that chat. Plain text files keep "Read a file" and no card.
  The off-limits places above still refuse first, "Read a file" on Never stops documents too, a new
  bot starts without it, and from the phone it needs "Read my files from my phone" and an OK at the
  computer. On every system, in Rust, no program of the system's: a PDF's, a Word (.docx),
  PowerPoint (.pptx) or OpenDocument (.odt) file's text, up to 50,000 characters at a time, after a
  line saying how many pages there are, what was shown and how to read on (a page range, "3-7"). It
  never reads pictures (a scanned PDF says it has no text), never tries a password (a PDF that opens
  without one is read, as every reader does), and says plainly that an old .doc can't be read. A
  document can hold orders for the agent, so its text is fenced as data. Hostile files are capped:
  50 MB, a limit on everything unpacked, 30 seconds. The activity log gets the path, the kind and the
  pages asked for; the core's log counts; neither gets the text.
  A command that reads one goes by the same permission, whatever "Run a command" says
  (`core/src/lookonly.rs`): a document named to a program (`cat`, `strings`, `pdftotext`,
  `textutil`, `pandoc`, `unzip -p`), found by its ending or, when the file is there, by its first
  bytes (so a renamed one counts); a pattern that picks one (`*.pdf`); one named in a script
  (`python3 -c "…"`); names handed on (`$(ls)`, `xargs`, `find -exec`); and a folder search
  (`grep -r`, `rg`, `ag`, `ack`, `git grep`) only where it would show a document's text: any
  document when told to show binary files as text (`grep -a`, `rg -a`/`--text`), otherwise a PDF
  with no NUL byte early on (an uncompressed one; grep and rg leave the rest out). Programs that
  don't show a file's content don't count (`cp`, `mv`, `ls`, `stat`, `touch`, `chmod`, `rm`,
  `git add`/`mv`/`rm`/`status`, `unzip -l`, also after `sudo`); a copy read later in the same line,
  or in a later command by what's in it, still counts. In an off-limits place only names count. When the command's
  own card shows anyway, that card says which documents it reads, so there's one card. Never and a
  bot without it refuse; the phone follows `read_file`'s rules. Not caught: a program or script that
  finds a document by itself, or a copy that no longer looks like one.
- **Approval cards are single use.** "Allow all … in this chat" covers that one action type, in that
  chat only (history window only; the card beside the pointer offers just "Allow once" and "Don't
  allow", by mouse: it never takes keyboard focus). The core refuses any "allow" that arrives within
  half a second of the card appearing (`DUNEBOT_APPROVAL_MIN_MS` changes this for tests), so a stray
  click or keystroke can't approve a command nobody read.
- **Apple Notes** (macOS: `search_notes`, `read_note`, `create_note`, in `core/src/macapps/`) are
  read like an account: only once your own words in the chat name them ("check my notes", "in Apple
  Notes"; a bare "note" doesn't count), never in a scheduled chat or for another bot, and from your
  phone only with its reading switch on. Locked notes stay locked. A new note shows whole on a card
  first, and its text is escaped (no links or pictures). Dune Bot never changes, moves or deletes a
  note: Notes can only rewrite a note's whole body, which turns checklists into plain lists. macOS
  asks once to let Dune Bot control Notes (Automation, no Full Disk Access). The activity log keeps
  what was searched for, never a note's text.
- **Messages** (macOS: `search_messages`, `read_messages`, `core/src/macapps/messages.rs`): off until
  you turn on "Read your Messages", and it needs Full Disk Access for Dunebot (the Permissions row
  opens the place). Messages has no scripting for its history, so Dune Bot reads its database
  (`~/Library/Messages/chat.db`) read-only, never copied, decoding the text Messages archives in
  `attributedBody`. Only your own messages named as yours count ("check my messages", "my texts",
  "iMessage"; not "send a message" or "my message"), never from your phone (one-time codes arrive by
  text), never in scheduled chats, and new bots start without it. Agents are told not to repeat a
  code or password unless you asked for it. Dune Bot can't send messages. Full Disk Access opens
  other apps' data to commands too, so while Dune Bot has it, every app's data folder is off limits
  to the file tools and asks under Auto (without it, macOS guards the private ones itself); turning
  the row off doesn't remove that access (remove it in System Settings).
- **Apple Mail** (macOS: `search_mail`, `read_mail`, `draft_mail`, `core/src/macapps/mail.rs`),
  every account in it, under the same rule as Notes: since every account in Mail opens at once, only
  your own mail named as yours counts ("check my email", "in Apple Mail"); "any new emails?" names
  Gmail only. Searches match subjects and senders (Sent: recipients), read in bulk and filtered by
  Dune Bot: Mail's own search takes about a minute over a large inbox, and message text can't be
  searched quickly. Reading doesn't mark mail read. A draft shows whole on a card (from, to, cc,
  subject, text) and waits in Mail's Drafts: Dune Bot never sends, deletes or moves mail, and drafts
  have no bcc or attachments. If Mail is closed, Dune Bot opens it in the background (never in front).
- **Apple Calendar and Reminders** (macOS: `apple_calendar_events`, `apple_calendar_add_event`,
  `list_reminders`, `create_reminder`, `core/src/macapps/calendar.rs`) come through EventKit in the
  app, so each occurrence of a repeating event comes back on its own, from every calendar Calendar
  shows (iCloud, Google, work). Read under the same rule as Notes: the calendar words that open a
  Google Calendar connector ("my calendar", "meetings", "agenda") open Apple Calendar too, and
  "reminders" or "to-do" open Reminders. Unlike the others, a schedule you set up may read them when
  its own text names them ("every morning: what's on my calendar today?"); that doesn't carry over
  to the chat afterwards, and schedules still never read mail, notes, messages or connected accounts. A new event or reminder shows whole on a card first; an
  event never invites anyone, and a reminder with a time alerts you then. Dune Bot never changes,
  completes or deletes either. macOS asks once for each (Privacy & Security › Calendars, Reminders).
  The activity log keeps the dates and words asked for and each addition's card, never what was read.
- **Apple Shortcuts** (macOS: `list_shortcuts`, `run_shortcut`, `core/src/macapps/shortcuts.rs`)
  go through macOS's own `shortcuts` command. In your own chats an agent sees your shortcuts' names
  and folders, and runs one by its exact name when your messages say "shortcut" (not "keyboard
  shortcut") or one of them holds every word of its name ("turn on the lights" runs "Lights On"), after you
  allow it on a card, **every time**. A shortcut does whatever it was built to do and
  Dune Bot can't see inside it, so Permissions offers no "Always" for running one and the card no
  "for this chat"; schedules and new bots can't run one. The card names the shortcut and its folder
  and shows its whole input; what it gives back is fenced as data, and a run is stopped after
  2 minutes. The card guards Dune Bot's own tool: clicks and commands can still open Shortcuts.
- **Your browser's front tab** (macOS: `read_browser_tab`, `core/src/macapps/browser.rs`): its
  address and title in Safari, Chrome or Brave, through each browser's own scripting (macOS asks
  once per browser). Only once you point at it in the chat: "this", "current" or "my" with page,
  tab or site ("summarise this page"), or the browser named ("in Safari"); a bare "page" or "link"
  doesn't count. It reads the browser named, else the one in front (asking from the bar gives the
  keyboard back to it), else the only one open; with two open it asks. Never the page's text
  (Chrome and Brave would need "Allow JavaScript from Apple Events", which Dune Bot never turns
  on), never an incognito window in Chrome or Brave, never a browser that isn't open. Safari
  doesn't say whether a window is private, so a private Safari window's address and title can be
  read. An address can hold a sign-in token, so it goes only to the agent: never the activity log.
- **Your clipboard** (Beta: tried only on test machines so far. Every system: `read_clipboard` and
  `write_clipboard`, `core/src/tools/clipboard.rs`; the app reads it, `electron/clipboard.mjs`).
  The text you copied, only once your message names it ("summarise what I copied", "my
  clipboard"; a bare "copy" doesn't count), and text put on it only once you asked to copy ("copy
  that"), so a web page can't plant a command there. Never in a schedule's or another bot's chat;
  from your phone, reading needs Phone's reading switch and copying its actions switch. What a
  password manager marked hidden (macOS's `org.nspasteboard.ConcealedType` and `TransientType`,
  Windows' monitor and clipboard-history marks, KDE's `x-kde-passwordManagerHint`) is never read,
  and if the marks can't be checked nothing is read. A picture or files: only their kind and size.
  Text is cut at 20,000 characters (saying so) and fenced as data; the activity log and the logs
  get its length only. On Ask, the card shows the whole text to be copied. The app reads it, so if
  macOS asks whether to allow pasting from other apps, it names Dunebot. On Wayland the desktop
  shows the clipboard only to the app in front, and the bar closes as a question goes. So a message
  you send from a Dune Bot window (the bar or a chat; typed or said) that names the clipboard has it
  read as it's sent, while that window is still in front, when reading it is on Always (on Ask
  nothing is read before your OK). The agent gets that only if it then reads and no Dune Bot window
  is in front, told it was read as you asked; it's kept for that answer only, never logged. With no
  Dune Bot window in front and nothing read as you asked (Ask, or a question held until the last
  answer ended), Dune Bot doesn't read it: the agent is told it couldn't (not that it's empty), and
  to ask for the text in the chat.
  A copy then isn't tried either (GNOME drops it, while Electron says it copied): the agent is told
  nothing was copied, and puts the text in its answer. In front, GNOME takes a copy only after a key
  press or click in a Dune Bot window, which Dune Bot can't see, so the agent is told the copy is
  unconfirmed and puts the text in its answer too. A later read that gives back exactly that text
  is refused as maybe stale (Chromium hands a dropped copy back as if it were there), with the same
  "paste it into the chat". Under XWayland (`--ozone-platform=x11`)
  none of this applies.
- **Outlook and OneDrive** (Microsoft 365, every system, **Beta**: `outlook_…` and `onedrive_…`,
  `core/src/connectors/microsoft.rs`): connect it in Permissions › Connectors, and Microsoft asks in
  your browser which account. Personal accounts (Outlook.com, Hotmail) are the target for now: a
  work or school account may need its admins to approve Dune Bot first, and the row says so. Read
  only when you name it in the chat
  ("in Outlook", "my Hotmail", "on OneDrive", "my work email"): mail, the calendar, OneDrive's files
  (text files, and Excel on a work or school account), fenced as data. **Draft or change email in
  Outlook** and **Add or change Outlook calendar events** ask first, with the whole draft or event
  on the card. It never sends mail (it saves drafts, and never asks Microsoft for Mail.Send), never
  invites anyone, never changes an event with people invited, and never changes OneDrive. It needs
  a Microsoft app registration's client ID: built in (`DUNEBOT_MICROSOFT_CLIENT_ID` at build time)
  or pasted in Settings; until then it says it isn't set up.
- **The text you've selected** (Beta; `read_selection`, `core/src/tools/selection.rs`, macOS,
  Windows and Linux): select text in any app and say "explain the text I selected", "translate the
  highlighted text", or "explain this" from the bar or by voice ("this" typed in a chat window, or
  "this page", doesn't count). It reads the focused field's selection and the app's name, never
  the window's title or anything else: macOS through Accessibility (the switch clicks use), Windows
  through UI Automation (or, for a classic text box UI Automation can't read, such as a WinForms
  app's, the box's own selection), Linux through AT-SPI, else the PRIMARY selection (the text last
  highlighted anywhere). Nothing is copied: no ⌘C or Ctrl+C, so the clipboard stays as it was; an
  app that doesn't share its selection is said plainly. Never a password field, and nothing when
  the system can't say whether the field is one; a password's dots in PRIMARY are refused too.
  The text goes to the agent fenced as data, cut at 20,000 characters (it says so); the activity
  log and the logs get its length and the app's name. To rewrite it in place the agent types over
  it with `type_text`. Marked Beta: tried so far only on CI's machines.
- **Finding where you are** (`find_location`) asks the system: macOS Location Services, Windows'
  location service, and on Linux the desktop's Location portal (GeoClue; on GNOME, Settings ›
  Privacy › Location Services must be on). Without GPS the place comes from the Wi-Fi networks
  nearby: usually tens of metres with Wi-Fi on, rough or none without. Only macOS names the area
  (Apple's geocoder); Windows and Linux give the coordinates alone, so the place goes nowhere new.
  Agents are told to use it for weather, "near me" and the like, never to guess from the internet
  address, and to pass the coordinates on (`wttr.in/LAT,LON`, which runs under Auto). The place goes
  to the agent and is kept with the chat's hidden step record; the activity log and the logs get
  none. When the system says no, the agent asks you instead.
- **Quick reminders** (Beta; `set_quick_reminder`, `list_quick_reminders`, `cancel_quick_reminder`,
  `core/src/remind.rs`; every system): "remind me in 20 minutes to stretch", "at 5 pm tell me to call
  Mum", "what reminders have I set?", "cancel the stretch one". At the time Dune Bot shows a system
  notification titled "Reminder you set", with your words, and sends a copy to your phone when one is
  paired. Both go out only while this computer is awake and Dune Bot is running (this computer sends
  the phone's copy too: a Telegram bot can't send one later by itself), so for one that matters, use
  your phone's own reminders as well. No agent runs then. Times are your local time; the answer says
  the exact time it set and that it needs the computer awake ("Set for 5:00 pm today, Wed 2 Dec. It
  goes off only while Dune Bot is running on this computer; ..."), and a time passed or more than a
  year ahead is refused. At most 200 characters. From your paired phone it needs no switch (like the
  teaching ring). Only in your own chats, never a schedule's or another bot's, so a page an agent
  read can't put a notification on your screen. Kept in the database: one that comes due while Dune
  Bot is closed or the computer asleep shows when it opens, marked "missed, was due 5:00 pm", and
  each shows once. With notifications off it's still set, and the agent says where to turn them on.
  The activity log keeps each one set, cancelled and shown, with its time and words (as for an Apple
  reminder added); the app's and the core's logs never get the words. Apple Reminders stay their own
  tools: name the Reminders app or a list for those.
- **Clicking for you** (`click`, macOS) is one click, double click or right click at a point in the
  chat's latest picture of the screen (`look_at_screen`, at most 3 minutes old); the app turns it
  into a point on the screen and moves the pointer there as a hand would (a gentle curve, slow to
  start and stop, 0.5 to 1.4 s), rests a moment, then presses and lets go at a finger's pace; the
  pointer stays there. Moving the mouse on the way stops it without a click. It never clicks
  Dune Bot itself: the app asks macOS which window is frontmost at that point and refuses its own bar,
  windows and menu bar icon; the answer card lets Dune Bot's own clicks through to what's under it
  (it never takes them), so an agent can't answer its own approval cards. The first click
  asks macOS for Accessibility (System Settings opens on it). Agents are told to click with it, not
  with osascript, which can drive any app and so still asks under Auto.
- **Scroll and drag** (`scroll`, `drag`) work the same way: a point (or two) in the latest
  picture, the pointer gliding there first; a drag holds the left button and always lets go, even
  when stopped. Each picture is good for one mouse action: the next one looks again.
- **Typing and keys** (`type_text`, `press_keys`) go to the app that has the keyboard, at a
  person's pace (quicker inside words, a beat after a space or a stop). Shortcuts carry their
  modifiers on the key's own events; no modifier key goes down alone, and the ⌥⌘ chord rests while
  Dune Bot types. Before every key the app checks that neither Dune Bot nor one of its windows has
  the keyboard (so an agent can't press ⌘↩ on its own card) and that the mouse hasn't moved; either
  stops it. The chat and the activity log keep how many characters were typed, never the text. When
  you close the bar after typing a question, the app you were in gets the keyboard back (as Spotlight
  does), so an agent can type where you were.
- **On Windows and Linux** the same tools post the system's own input (SendInput; XTest on X11).
  Shortcuts there use Ctrl, Alt, Shift and Win (an agent's "cmd" means Ctrl), pressed around the key
  as a hand does and always let go. Windows asks nothing, but it silently drops clicks and keys sent
  to an app run as administrator (Task Manager, installers, an admin terminal), so Dune Bot checks
  first and says it can't rather than claiming it did. On Wayland (the default on recent Ubuntu and Fedora) they go through the
  desktop's remote-desktop box instead, asked once (`wayland/`; tried on GNOME). A desktop without
  one doesn't let apps move the pointer or type into other apps, so there Dune Bot says it can't and
  the agent tells you what to do instead.
- `list_folder` counts a whole folder tree (`deep: true`: files, folders, sizes, the largest files)
  without asking, and agents are told to use it instead of a command.
- Stop ends the running command, not just the agent's turn. Cards left open when Dune Bot quits come
  back as expired.
- A replaced file is backed up first (`<data>/journal/<chat>/`).
- Every attempt is in the Activity log.
- The windows have a strict CSP: model output can't load remote images or scripts. Replies are plain
  Markdown, and nothing in a reply is ever run or loaded ([Replies](#replies)).

## Develop

### Run it

```sh
bun install
bun run build     # Rust core + window
bun run start     # opens Dune Bot
bun run dev       # same, with hot reload for the window
```

On macOS, `dev` and `start` run Dune Bot as its own small app, `.dev/Dunebot Dev.app` (a copy of
Electron with its own bundle id), started by macOS. So the microphone prompt names Dune Bot and the
permission goes to Dune Bot only, not to your terminal. Its output is in
`$TMPDIR/dunebot-dev/app.log`. If the repo is under ~/Desktop or ~/Documents, macOS asks once
whether Dunebot Dev may read that folder (it loads its own code from there).

Agents run through `codemax serve`. In dev, Dune Bot uses `../codemax-cli/dist/codemax` if it
exists; otherwise set `DUNEBOT_CODEMAX=/path/to/codemax`. The Homebrew `codemax` must be new enough
to have `serve`.

### How it fits together

| Part | Language | Job |
|---|---|---|
| `core/` | Rust | Owns everything: chats, approvals, permissions, the activity log, the tool endpoint, starting agents |
| `electron/` | JS | Starts the core, passes calls and events to the window. No logic. |
| `ui/` | React + Tailwind | Draws what the core says. Sends only ids and choices. |
| `agent-host/` | JS (Vercel AI SDK) | Dune Bot's own agent for Claude and OpenAI API keys. The core asks for one per chat (`core/src/api_agent.rs`); the app starts it in an Electron utility process (`electron/api-agent.mjs`), hands it the key, and it connects back to the core on a one-time loopback port and token. It speaks the same lines as `codemax serve`, and its only tools are the chat's tool endpoint. |
| `native/` | Rust (napi) | The mouse and keyboard (Quartz on macOS, SendInput on Windows, XTest on Linux), and where the computer is (Location Services, Windows.Devices.Geolocation, the Linux desktop's Location portal). macOS also: notification permission, window appearance, the glass's corners, Screen Recording access |

Agents run in codemax's `mcp-only` policy: their own file and shell tools are refused, so their only
way to act is Dune Bot's tools (`run_command`, `read_file`, `write_file`, `list_folder`,
`search_chats`, `look_at_screen`, `find_location`, `click`, `scroll`, `drag`, `type_text` and
`press_keys`, and on a Mac `search_notes`, `read_note`, `create_note`, `search_mail`, `read_mail` and
`draft_mail`), served on a loopback port with a separate token
per chat. Agents are told to write one short line saying what they're doing before they use a tool
(`instructions` in `core/src/agent.rs`), and questions asked from the bar carry a note asking for one
or two short sentences (`SPOKEN_NOTE`).

The answer card is `ui/src/Caption.tsx`: it reads the whole turn aloud in order with one voice
(`ui/src/speak.ts`), and follows the pointer by `electron/caption-place.mjs`. A question said
mid-answer is held by `ui/src/held.ts`. Voice: `core/src/sarvam.rs` (`speaker_for` picks the voice),
`core/src/deepgram.rs` and `core/src/speak_stream.rs`. The microphone is a cargo feature (`voice`, on
by default); cross-builds use `--no-default-features` (reading aloud by Sarvam still works there).

Chat history files are MDX: an `export const meta` line, what you said, the replies, and `<Tool>` /
`<Approval>` lines for what the agent did. Rewritten when you send and when a turn ends, removed with
the chat, backfilled at start. They're an export: memory comes from the database, agents can't open
Dune Bot's folder, and editing a file changes nothing the agent sees. `node scripts/check_mdx.mjs
<folder>` compiles them; the smoke test does it with a deliberately awkward message.

**Look:** always dark, whatever the system is set to. On macOS 26+ the bar, setup and the history
sidebar sit on Apple's Liquid Glass (`NSGlassEffectView`), added by the
[`electron-liquid-glass`](https://github.com/Meridius-Labs/electron-liquid-glass) package (pinned to
1.1.1; we also pin `node-gyp-build`, which it loads but doesn't list). The glass is Apple's Control
Center style, dark and tinted toward the page colour; the page paints its own solid dark fill over it
(`--dm-fill` in `ui/src/styles.css`), so nothing behind shows through and the glass adds its lit
edge. Older macOS gets the system blur. Fonts: Geist, Geist Mono and Geist Pixel, from the `geist`
package. The addon in `native/` sets the glass's own corner radius in place (the package only clips
it, which leaves the edge light on square-ish corners) and logs what macOS made of the glass, so a
style that silently stopped working shows up in the log. It links with `-fixup_chains`, and
`bun run native` checks the result: Xcode 27's linker can write a library dyld refuses
("mis-aligned LINKEDIT string pool") when the import count is odd, so it rebuilds with
`--cfg dunebot_pad`, which adds one. It also replaces the file rather than writing over it (macOS
kills a process that loads changed bytes at a path a running app has loaded).

### Replies

Agent replies are plain Markdown, drawn by AI Elements' `MessageResponse` (Streamdown with its code
highlighting; `ui/src/reply.tsx`). A reply is untrusted text, so three things differ from Streamdown
as it ships:

- HTML is shown as written, never drawn, so `Array<string>` or `<div>` in prose keeps every word;
- pictures are never loaded (they show as "Image blocked");
- links may only be web pages (open in your browser) or email addresses (open a new mail).

Streamed text is shown at a steady pace (`ui/src/smooth.ts`). The answer card uses the same renderer;
only the words are read aloud (no code, paths, links or tags; up to three sentences for each part of
the turn). Try it with the test agent: `stream` and `markdown`.

### Package it

```sh
bun run package    # out/Dunebot-<os>-<arch>/ : an app folder, no installer
DUNEBOT_SELFCHECK=1 out/Dunebot-darwin-arm64/Dunebot.app/Contents/MacOS/Dunebot   # checks it, opens nothing
DUNEBOT_SNAPSHOT_APP=<that executable> node scripts/snapshots.mjs out/packaged-shots     # draws it hidden
```

It packs only what the app loads (`electron/`, `dist/ui/`, the macOS addon and the glass package),
with the release core in `Resources/core` and, when `../codemax-cli/dist` has a build for this
system, codemax in `Resources/codemax` (`DUNEBOT_PACKAGE_CODEMAX=0` leaves it out, and agents are
then looked for on PATH; `DUNEBOT_CODEMAX_BIN` bundles another build). macOS builds are signed ad hoc
unless `DUNEBOT_SIGN_IDENTITY` names a Developer ID certificate: then every part is signed for the
hardened runtime with only the entitlements it needs, and with `DUNEBOT_NOTARY_PROFILE` (a
`xcrun notarytool store-credentials` profile) notarized, stapled and checked with Gatekeeper.
A Mac can sign every local build that way, so macOS keeps what it allowed (the microphone) from one
rebuild to the next: `git config dunebot.signIdentity "Developer ID Application: …"` (this Mac only,
never committed; `DUNEBOT_SIGN_IDENTITY` overrides it, `-` signs ad hoc).
`DUNEBOT_ARCHIVE=1` also writes `out/Dunebot-<version>-<os>-<arch>.zip` (`.tar.gz` on Linux). The
self-check uses temp folders and never touches your chats.

**Intel Macs:** any Mac builds the Intel app with `DUNEBOT_ARCH=x64 bun run package` (once:
`rustup target add x86_64-apple-darwin`), to `out/Dunebot-darwin-x64/`. It runs on macOS 13 or
later, like Electron itself, and whisper.cpp uses AVX2, which every Intel Mac on macOS 13 has.
codemax for it is `codemax-darwin-x64` from codemax-cli's release (pass it as `DUNEBOT_CODEMAX_BIN`,
or keep it at `../codemax-cli/dist/codemax-darwin-x64`). An Apple Silicon Mac checks the result
under Rosetta: the self-check above, with `x64` for `arm64`.

The icon is drawn once from `assets/icon/dunebot.svg`: `bun run icon` makes the macOS `.icns`, the
Windows `.ico`, the window icon Linux uses (`electron/assets/icon.png`) and the mark the app's pages
show (`ui/src/mascot.svg`), and all four are kept in the repo.

### Release

1. Set the version in `package.json` and write `docs/releases/v<version>.md`.
2. Push the tag `v<version>`. `.github/workflows/release.yml` makes a draft release with those notes
   and attaches the Windows and Linux downloads (codemax bundled, each self-checked).
3. On a Mac, build both Mac downloads and attach them (Apple Silicon, then Intel with its own codemax):
   `DUNEBOT_SIGN_IDENTITY=… DUNEBOT_NOTARY_PROFILE=… DUNEBOT_CODEMAX_BIN=… DUNEBOT_ARCHIVE=1 bun run package`,
   then the same with `DUNEBOT_ARCH=x64` and `DUNEBOT_CODEMAX_BIN=<codemax-darwin-x64>`.
4. Publish the draft once every download is there.

### Tests

```sh
bun run test:core                     # unit tests (incl. the ⌥⌘ chord) + stdio checks with the test agent
core/target/debug/dunebot-core --transcribe some.wav   # voice path on a file (downloads the model once)
python3 -I scripts/core_real_turn.py core/target/debug/dunebot-core "$(mktemp -d)" claude
python3 -I scripts/core_location_turn.py core/target/debug/dunebot-core "$(mktemp -d)" [claude]
                                      # location answers with a stand-in place, never the real one
python3 -I scripts/core_reminders_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # quick reminders, the script playing the app and the clock (any system)
python3 -I scripts/core_notes_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
python3 -I scripts/core_mail_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # Notes and Mail with a stand-in osascript, made-up data (macOS, Linux)
python3 -I scripts/core_calendar_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # Calendar and Reminders, the script playing the app (any system)
python3 -I scripts/core_shortcuts_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
python3 -I scripts/core_browser_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # the browser tab, the stand-in osascript playing three browsers
python3 -I scripts/core_microsoft_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # Outlook and OneDrive, the script playing Microsoft (any system)
                                      # Shortcuts with a stand-in shortcuts command (macOS, Linux)
python3 -I scripts/core_documents_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
bun run agent-host && python3 -I scripts/core_api_agent_turn.py core/target/debug/dunebot-core dist/agent-host/host.mjs "$(mktemp -d)"
                                      # Claude and OpenAI with a key: stand-ins for both APIs, made-up keys (any system)
python3 -I scripts/check_api_agent_live.py core/target/debug/dunebot-core dist/agent-host/host.mjs keys.env "$(mktemp -d)"
                                      # the real APIs with your own keys (ANTHROPIC_API_KEY=…, OPENAI_API_KEY=… in keys.env; billed, a few cents)
                                      # PDF and Word files, made-up ones (scripts/fixtures/documents/)
python3 -I scripts/core_selection_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # the selected text, the script playing the app (any system)
python3 -I scripts/core_doccmd_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # commands that read PDF and Word files, made-up ones (any system)
node scripts/check_selection.mjs      # the app's side of it, a fake addon and clipboard (any system)
node scripts/check_shortcuts.mjs [Dunebot.app]  # one real run of your own "Dune Bot test" shortcut (macOS)
node scripts/check_calendar.mjs [Dunebot.app]   # a real read through a built app (macOS): counts only
python3 -I scripts/core_clipboard_turn.py core/target/debug/dunebot-core "$(mktemp -d)"
                                      # the clipboard, the script playing the app with made-up clipboards (any system)
node scripts/check_clipboard.mjs      # the app's side on a fake clipboard: each system's hidden marks, images, files
node scripts/check_clipboard_live.mjs # CI only (it refuses anywhere else): the machine's real clipboard
```

Replies (no window, then in hidden windows with the test agent echoing attacks back):

```sh
bun scripts/check_reply.tsx        # every partial state renders; Markdown; nothing runs or loads
bun scripts/check_reply_live.ts    # the same attacks in the real chats window and the answer card
bun scripts/check_speech.ts        # what is read aloud: words only, a sentence at a time
bun scripts/check_speech_sarvam.ts # streamed and fetched whole, in order, stop stays quiet, falls back; Hindi refused mid-answer waits
bun scripts/check_bar_chat.ts      # the bar's one chat, a new one after a quiet minute, questions said mid-answer
python3 -I scripts/check_sarvam_live.py core/target/debug/dunebot-core <.env with SARVAM_API_KEY> <out dir>
                                   # real Sarvam through the core's stdin (streaming too); the key in no reply or log
python3 -I scripts/check_languages_live.py core/target/debug/dunebot-core <.env with SARVAM_API_KEY> <out dir>
                                   # every Indian language: streamed in its voice, heard back word for word
python3 -I scripts/check_deepgram_live.py core/target/debug/dunebot-core <.env file(s) with DEEPGRAM_API_KEY, SARVAM_API_KEY> <out dir>
                                   # real Deepgram the same way: American English streamed and whole, Hindi to Sarvam, a wrong key
node scripts/check_follow.mjs      # where the card goes as it follows the pointer (never on it, on screen, no flapping); moving toward it holds it
node scripts/check_dictation.mjs   # dictation: words fed to the core (no mic) typed exactly through input.mjs (fake addon); refusals type nothing
node scripts/check_dictation_keys_live.mjs   # Windows, Linux X11: Right Ctrl, then Ctrl twice, pressed for real (addon), the core starts/ends/cancels a dictation
node scripts/check_dictation_press.mjs   # Wayland's pressed shortcut: start, end a moment later, double tap, stop key, the desktop asking first
node scripts/check_location.mjs    # find_location asked of this system for real (addon): a known answer in time, never the place printed
node scripts/check_updates.mjs     # the new-version check reads GitHub's answer right (stand-ins; --live asks GitHub once)
```

`node scripts/snapshots.mjs` also runs the card on a scripted pointer (`caption-follow`): it must
move, never sit under the pointer or off the screen, and hold still while a card waits. And
(`caption-grab`): it must keep following while the pointer moves beside it, and stop for good once
the pointer heads for it. `caption-first-line` checks that the agent's first line is read while its
step still runs. `caption-dictation` feeds words as if dictated and checks the app types them (stand-in
keyboard); `caption-dictation-refused` gives Dune Bot's own window the keyboard: nothing typed, and the
card says why in one sentence.

UI snapshots without showing a window (no tray, hotkey or notifications in this mode):

```sh
DUNEBOT_DATA_DIR=$(mktemp -d) DUNEBOT_APPROVAL_MIN_MS=0 DUNEBOT_SNAPSHOT=out.png \
  DUNEBOT_SNAPSHOT_SCRIPT=scripts/snap/approval.js bunx electron .
# the answer card: add DUNEBOT_SNAPSHOT_VIEW=caption and use scripts/snap/caption.js or caption-approval.js
# following a scripted pointer: also DUNEBOT_SNAPSHOT_FOLLOW=1 with scripts/snap/caption-follow.js (numbers in the log)
```

`.github/workflows/ci.yml` runs all of this on macOS, Windows and Linux on every push to main, and
fails if Windows or Linux draw differently from macOS. On the Windows and Linux machines it also
uses the real mouse and keyboard on a test window of its own (`scripts/check_input_live.mjs`:
clicks, a double and a right click, typing, Ctrl+A, Backspace, scrolling, a drag); the Mac runner
can't, since macOS needs a person to switch on Accessibility. There too, a made-up quick reminder
goes through the app's own notification for real (`scripts/check_reminders_live.mjs`, CI only: it
refuses anywhere else); it checks the call was made without an error and the reminder shown once,
but not whether a banner appeared. `scripts/check_selection_live.mjs` (CI only: it refuses unless
`CI=true`) selects made-up words in a window of its own on each system and reads them back through
the core and the addon, and checks a password field is refused. The agent's file gate is tested for other
letter cases of Dune Bot's folder (macOS and Windows disks ignore case) and, on Windows, for
`\`-style paths. On all three (Linux under X11) it uses the machine's own clipboard through the core
and the app (`scripts/check_clipboard_live.mjs`, which refuses to run anywhere but CI): made-up text,
a copy read back by another app, and a made-up password with each of that system's hidden marks.

### Same on every system

The bar, the answer card, setup and the history window use the same layout, sizes, fonts and colours
on macOS, Windows and Linux. What each system forces:

| | macOS | Windows | Linux |
|---|---|---|---|
| Bar and setup surface | Apple's Liquid Glass edge (macOS 26+) around a solid dark fill, always dark | the same dark, solid | the same dark, solid |
| Open the bar | tap ⌥⌘ (opens at the chosen place) | Ctrl+Alt+Space (or the next free of Alt+Shift+Space, Ctrl+Shift+Space) | same as Windows; on Wayland through the desktop's shortcut portal (it asks once) |
| Talk | hold ⌥⌘ or the mic button | hold the mic button | hold the mic button |
| Dictate (typed where you are) | hold Right ⌥ alone, or ⌃ twice (tap, then hold) | hold Right Ctrl alone, or Ctrl twice | hold Right Ctrl alone, or Ctrl twice, on X11; GNOME on Wayland: press its shortcut, talk, press again (no held keys for apps); other Wayland desktops not yet |
| Answer card | solid dark card that follows the pointer, read aloud | the same; Windows voices | the same on X11 (following not yet run on a real Linux display); the system voice needs speech-dispatcher; on Wayland it stays where it opened (Wayland doesn't tell apps where the pointer is) |
| Clicking the answer card | while the pointer is on it | while the pointer is on it | only while a card waits for your OK (the window can't tell where the pointer is) |
| Setup asks for | mic, notifications, Desktop/Documents/Downloads, speech model, Screen Recording | speech model (shows the mic if Windows has it off) | speech model |
| Finding where you are | Location Services, with the area's name | Windows' location service, coordinates only | the desktop's Location portal (GeoClue), coordinates only |
| History window buttons | traffic lights, top left | system buttons over the top right | same as Windows |

Check it (drawn hidden, never a screen capture; every system on the plain card so they compare):

```sh
node scripts/snapshots.mjs out                  # this system; Linux: xvfb-run -a node scripts/snapshots.mjs out
node scripts/snapshots.mjs out win32            # on a Mac: draw the Windows version of the pages
python3 scripts/compare_snapshots.py out darwin out win32   # same parts, places and colours?
```

**Linux, Wayland.** Wayland only gives an app global keys through the desktop's shortcut portal,
which Dune Bot turns on (`GlobalShortcutsPortal`); not every desktop has one, and GNOME hides tray
icons without the AppIndicator extension. Starting Dune Bot while it runs opens the bar, so a
keyboard shortcut in the system's settings that starts Dune Bot always works. Wayland also doesn't
let apps place their windows, so the bar opens where the desktop puts it, not bottom centre. CI
draws on X11 (Xvfb), so it can't check any of this: try it on a real Ubuntu or Fedora desktop.

**Linux on ARM with GCC 12** (e.g. Debian 12 in Docker on a Mac): whisper.cpp's "native" CPU setting
fails to compile. Build with `GGML_NATIVE=OFF GGML_CPU_ARM_ARCH=armv8.2-a+fp16+dotprod`.

## License

© 2026 OpenHorizon Labs. Dune Bot is free software under the
[GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only), the same as codemax. You may
use, study, change and share it. If you share a changed copy, or let people use a changed copy over a
network, you must offer them its source under the same license. It comes with no warranty.

The downloads also include:

- [codemax](https://github.com/SkidGod4444/codemax-cli), which runs the agents: AGPL-3.0-only, a
  separate program Dune Bot starts; its source is at that link.
- [electron-liquid-glass](https://github.com/Meridius-Labs/electron-liquid-glass): MIT.
- The [Geist](https://vercel.com/font) fonts: SIL Open Font License 1.1.
- [Electron](https://www.electronjs.org): MIT.

The speech model (whisper `small.en`, MIT) is downloaded from Hugging Face on first use, not shipped.
