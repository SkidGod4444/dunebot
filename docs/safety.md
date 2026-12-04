# Safety

What Dune Bot lets an agent do, what it asks first, and what it never does. Defaults are in
[Using Dune Bot](guide.md#what-agents-may-do); each is set in **Permissions**.

## Beta

a row marked "Beta" in Permissions (or Settings) is new, and so far tried only on test
machines (CI's Windows, macOS and Linux), not on a real computer. The mark comes off once it has
been (`Action::BETA` in `core/src/policy.rs`; `ui/src/Beta.tsx`).

## Auto / Ask / Always / Never

per action, set in Permissions. **Auto** (commands only) runs a
command without asking unless something in it is risky (`core/src/lookonly.rs`, parsed, never a
guess): deleting, moving or saving files, admin, shells and interpreters, other apps, the screen,
speakers, mic or clipboard, network beyond a plain fetch shown on screen (curl/wget uploads, data,
other methods, saving), changing git, installs and builds, other agents, system settings. Those
ask, and the card says why ("Asking because rm changes, moves, saves or deletes files"). Home-wide
walks, `~/Library`, other disks, variables, private files, `/proc`, jq reading `env`, and Dune Bot's
own data always ask. What runs unasked gets a clean environment (PATH, HOME, locale). Pattern
matching can miss a disguised command, and a plain fetch can carry text in its address. On Windows
Auto always asks. Scheduled chats always ask.

## The file tools never touch

whatever the settings: SSH/GPG keys, cloud and package logins,
keychains, browser profiles, Messages, Mail, Notes, Calendar, Reminders and Shortcuts data, iPhone backups, `.env` files, Dune
Bot's own data; and while Dune Bot has Full Disk Access, every app's data folder (Safari, chat
apps, every app's container). A command
you allow runs with your full access and can reach these; the card shows it first.

## PDF and Word files

(`read_file`, `core/src/tools/documents.rs`; beta: tried only on test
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

## Approval cards are single use

"Allow all … in this chat" covers that one action type, in that
chat only (history window only; the card beside the pointer offers just "Allow once" and "Don't
allow", by mouse: it never takes keyboard focus). The core refuses any "allow" that arrives within
half a second of the card appearing (`DUNEBOT_APPROVAL_MIN_MS` changes this for tests), so a stray
click or keystroke can't approve a command nobody read.

## Apple Notes

(macOS: `search_notes`, `read_note`, `create_note`, in `core/src/macapps/`) are
read like an account: only once your own words in the chat name them ("check my notes", "in Apple
Notes"; a bare "note" doesn't count), never in a scheduled chat or for another bot, and from your
phone only with its reading switch on. Locked notes stay locked. A new note shows whole on a card
first, and its text is escaped (no links or pictures). Dune Bot never changes, moves or deletes a
note: Notes can only rewrite a note's whole body, which turns checklists into plain lists. macOS
asks once to let Dune Bot control Notes (Automation, no Full Disk Access). The activity log keeps
what was searched for, never a note's text.

## Messages

(macOS: `search_messages`, `read_messages`, `core/src/macapps/messages.rs`): off until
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

## Apple Mail

(macOS: `search_mail`, `read_mail`, `draft_mail`, `core/src/macapps/mail.rs`),
every account in it, under the same rule as Notes: since every account in Mail opens at once, only
your own mail named as yours counts ("check my email", "in Apple Mail"); "any new emails?" names
Gmail only. Searches match subjects and senders (Sent: recipients), read in bulk and filtered by
Dune Bot: Mail's own search takes about a minute over a large inbox, and message text can't be
searched quickly. Reading doesn't mark mail read. A draft shows whole on a card (from, to, cc,
subject, text) and waits in Mail's Drafts: Dune Bot never sends, deletes or moves mail, and drafts
have no bcc or attachments. If Mail is closed, Dune Bot opens it in the background (never in front).

## Apple Calendar and Reminders

(macOS: `apple_calendar_events`, `apple_calendar_add_event`,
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

## Apple Shortcuts

(macOS: `list_shortcuts`, `run_shortcut`, `core/src/macapps/shortcuts.rs`)
go through macOS's own `shortcuts` command. In your own chats an agent sees your shortcuts' names
and folders, and runs one by its exact name when your messages say "shortcut" (not "keyboard
shortcut") or one of them holds every word of its name ("turn on the lights" runs "Lights On"), after you
allow it on a card, **every time**. A shortcut does whatever it was built to do and
Dune Bot can't see inside it, so Permissions offers no "Always" for running one and the card no
"for this chat"; schedules and new bots can't run one. The card names the shortcut and its folder
and shows its whole input; what it gives back is fenced as data, and a run is stopped after
2 minutes. The card guards Dune Bot's own tool: clicks and commands can still open Shortcuts.

## Your browser's front tab

(macOS: `read_browser_tab`, `core/src/macapps/browser.rs`): its
address and title in Safari, Chrome or Brave, through each browser's own scripting (macOS asks
once per browser). Only once you point at it in the chat: "this", "current" or "my" with page,
tab or site ("summarise this page"), or the browser named ("in Safari"); a bare "page" or "link"
doesn't count. It reads the browser named, else the one in front (asking from the bar gives the
keyboard back to it), else the only one open; with two open it asks. Never the page's text
(Chrome and Brave would need "Allow JavaScript from Apple Events", which Dune Bot never turns
on), never an incognito window in Chrome or Brave, never a browser that isn't open. Safari
doesn't say whether a window is private, so a private Safari window's address and title can be
read. An address can hold a sign-in token, so it goes only to the agent: never the activity log.

## Your clipboard

(Beta: tried only on test machines so far. Every system: `read_clipboard` and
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

## Outlook and OneDrive

(Microsoft 365, every system, **Beta**: `outlook_…` and `onedrive_…`,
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

## The text you've selected

(Beta; `read_selection`, `core/src/tools/selection.rs`, macOS,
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

## Finding where you are

(`find_location`) asks the system: macOS Location Services, Windows'
location service, and on Linux the desktop's Location portal (GeoClue; on GNOME, Settings ›
Privacy › Location Services must be on). Without GPS the place comes from the Wi-Fi networks
nearby: usually tens of metres with Wi-Fi on, rough or none without. Only macOS names the area
(Apple's geocoder); Windows and Linux give the coordinates alone, so the place goes nowhere new.
Agents are told to use it for weather, "near me" and the like, never to guess from the internet
address, and to pass the coordinates on (`wttr.in/LAT,LON`, which runs under Auto). The place goes
to the agent and is kept with the chat's hidden step record; the activity log and the logs get
none. When the system says no, the agent asks you instead.

## Quick reminders

(Beta; `set_quick_reminder`, `list_quick_reminders`, `cancel_quick_reminder`,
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

## Clicking for you

(`click`, macOS) is one click, double click or right click at a point in the
chat's latest picture of the screen (`look_at_screen`, at most 3 minutes old); the app turns it
into a point on the screen and moves the pointer there as a hand would (a gentle curve, slow to
start and stop, 0.5 to 1.4 s), rests a moment, then presses and lets go at a finger's pace; the
pointer stays there. Moving the mouse on the way stops it without a click. It never clicks
Dune Bot itself: the app asks macOS which window is frontmost at that point and refuses its own bar,
windows and menu bar icon; the answer card lets Dune Bot's own clicks through to what's under it
(it never takes them), so an agent can't answer its own approval cards. The first click
asks macOS for Accessibility (System Settings opens on it). Agents are told to click with it, not
with osascript, which can drive any app and so still asks under Auto.

## Scroll and drag

(`scroll`, `drag`) work the same way: a point (or two) in the latest
picture, the pointer gliding there first; a drag holds the left button and always lets go, even
when stopped. Each picture is good for one mouse action: the next one looks again.

## Typing and keys

(`type_text`, `press_keys`) go to the app that has the keyboard, at a
person's pace (quicker inside words, a beat after a space or a stop). Shortcuts carry their
modifiers on the key's own events; no modifier key goes down alone, and the ⌥⌘ chord rests while
Dune Bot types. Before every key the app checks that neither Dune Bot nor one of its windows has
the keyboard (so an agent can't press ⌘↩ on its own card) and that the mouse hasn't moved; either
stops it. The chat and the activity log keep how many characters were typed, never the text. When
you close the bar after typing a question, the app you were in gets the keyboard back (as Spotlight
does), so an agent can type where you were.

## On Windows and Linux

the same tools post the system's own input (SendInput; XTest on X11).
Shortcuts there use Ctrl, Alt, Shift and Win (an agent's "cmd" means Ctrl), pressed around the key
as a hand does and always let go. Windows asks nothing, but it silently drops clicks and keys sent
to an app run as administrator (Task Manager, installers, an admin terminal), so Dune Bot checks
first and says it can't rather than claiming it did. On Wayland (the default on recent Ubuntu and Fedora) they go through the
desktop's remote-desktop box instead, asked once (`wayland/`; tried on GNOME). A desktop without
one doesn't let apps move the pointer or type into other apps, so there Dune Bot says it can't and
the agent tells you what to do instead.

## Also

- `list_folder` counts a whole folder tree (`deep: true`: files, folders, sizes, the largest files)
without asking, and agents are told to use it instead of a command.
- Stop ends the running command, not just the agent's turn. Cards left open when Dune Bot quits come
back as expired.
- A replaced file is backed up first (`<data>/journal/<chat>/`).
- Every attempt is in the Activity log.
- The windows have a strict CSP: model output can't load remote images or scripts. Replies are plain
Markdown, and nothing in a reply is ever run or loaded ([Replies](development.md#replies)).
