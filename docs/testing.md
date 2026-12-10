# Testing Hope

Everything here uses made-up data: stand-ins for osascript, the app, the clipboard, the addon and the AI services. Checks that touch a real account, key or device say so.

## Everything on a Mac, at once

```sh
node scripts/test_mac.mjs                  # every macOS check: stand-ins, hidden windows, the packaged app (~25 min)
node scripts/test_mac.mjs --only core-unit,notes   # some suites; --skip-build when all is built
node scripts/test_mac.mjs --groups live    # this Mac's keychain, a made-up key (macOS may ask)
HOPE_CODEMAX=… node scripts/test_mac.mjs --groups agent   # three real agent turns on your account
```

Each suite writes its own log, and a table at the end says which passed. The live input, clipboard and
notification checks aren't in it: they use the machine's own screen and clipboard, so they run only in CI.

## The core and its tools

```sh
bun run test:core                     # unit tests (incl. the ⌥⌘ chord) + stdio checks with the test agent
core/target/debug/hope-core --transcribe some.wav   # voice path on a file (downloads the model once)
python3 -I scripts/core_real_turn.py core/target/debug/hope-core "$(mktemp -d)" claude
python3 -I scripts/core_location_turn.py core/target/debug/hope-core "$(mktemp -d)" [claude]
                                      # location answers with a stand-in place, never the real one
python3 -I scripts/core_reminders_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # quick reminders, the script playing the app and the clock (any system)
python3 -I scripts/core_notes_turn.py core/target/debug/hope-core "$(mktemp -d)"
python3 -I scripts/core_mail_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # Notes and Mail with a stand-in osascript, made-up data (macOS, Linux)
python3 -I scripts/core_calendar_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # Calendar and Reminders, the script playing the app (any system)
python3 -I scripts/core_shortcuts_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # Shortcuts with a stand-in shortcuts command (macOS, Linux)
python3 -I scripts/core_browser_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # the browser tab, the stand-in osascript playing three browsers
python3 -I scripts/core_quit_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # quitting mid-command stops the command (macOS, Linux)
cargo test --manifest-path native/Cargo.toml --lib
                                      # the addon: shortcut keys on the French, German and US layouts,
                                      # reminder dates in Gregorian, password fields (macOS)
python3 -I scripts/core_microsoft_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # Outlook and OneDrive, the script playing Microsoft (any system)
python3 -I scripts/core_documents_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # PDF and Word files, made-up ones (scripts/fixtures/documents/)
bun run agent-host && python3 -I scripts/core_api_agent_turn.py core/target/debug/hope-core dist/agent-host/host.mjs "$(mktemp -d)"
                                      # Claude and OpenAI with a key: stand-ins for both APIs, made-up keys (any system)
python3 -I scripts/check_api_agent_live.py core/target/debug/hope-core dist/agent-host/host.mjs keys.env "$(mktemp -d)"
                                      # the real APIs with your own keys (ANTHROPIC_API_KEY=…, OPENAI_API_KEY=… in keys.env; billed, a few cents)
python3 -I scripts/core_selection_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # the selected text, the script playing the app (any system)
python3 -I scripts/core_doccmd_turn.py core/target/debug/hope-core "$(mktemp -d)"
                                      # commands that read PDF and Word files, made-up ones (any system)
node scripts/check_selection.mjs      # the app's side of it, a fake addon and clipboard (any system)
node scripts/check_shortcuts.mjs [Hope.app]  # one real run of your own "Hope test" shortcut (macOS)
node scripts/check_calendar.mjs [Hope.app]   # a real read through a built app (macOS): counts only
python3 -I scripts/core_clipboard_turn.py core/target/debug/hope-core "$(mktemp -d)"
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
bun scripts/check_bar_chat.ts      # the bar talks to the main agent (kept, replaced if deleted), agent states, questions said mid-answer
bun scripts/check_crew.ts          # the agents on the screen's edge: who's there, in what order, where the window goes
bun scripts/check_mascot.ts        # each agent's own mascot (ui/src/mascot): same id, same look; a look the core keeps drawn as kept (and guarded), an old window's handed over; sound SVG in every state; face inside the body; ink contrast; live glances inside the eye
node scripts/check_crew_window.mjs # their window: hidden for pictures, click-through but for them (everywhere while Hope clicks), off on Wayland
python3 -I scripts/check_sarvam_live.py core/target/debug/hope-core <.env with SARVAM_API_KEY> <out dir>
                                   # real Sarvam through the core's stdin (streaming too); the key in no reply or log
python3 -I scripts/check_languages_live.py core/target/debug/hope-core <.env with SARVAM_API_KEY> <out dir>
                                   # every Indian language: streamed in its voice, heard back word for word
python3 -I scripts/check_deepgram_live.py core/target/debug/hope-core <.env file(s) with DEEPGRAM_API_KEY, SARVAM_API_KEY> <out dir>
                                   # real Deepgram the same way: American English streamed and whole, Hindi to Sarvam, a wrong key
node scripts/check_follow.mjs      # where the card goes as it follows the pointer (never on it, on screen, no flapping); moving toward it holds it
node scripts/check_dictation.mjs   # dictation: words fed to the core (no mic) typed exactly through input.mjs (fake addon); refusals type nothing
node scripts/check_dictation_keys_live.mjs   # Windows, Linux X11: Right Ctrl, then Ctrl twice, pressed for real (addon), the core starts/ends/cancels a dictation
node scripts/check_dictation_press.mjs   # Wayland's pressed shortcut: start, end a moment later, double tap, stop key, the desktop asking first
node scripts/check_location.mjs    # find_location asked of this system for real (addon): a known answer in time, never the place printed
node scripts/check_updates.mjs     # the new-version check reads GitHub's answer right (stand-ins; --live asks GitHub once)
node scripts/check_input.mjs       # clicks, typing, shortcuts by keyboard layout, drags (dropped, or undone when stopped): a fake addon
node scripts/check_bar_window.mjs  # closing the bar hides it; opening Hope again shows a window
node scripts/check_setup_needed.mjs   # setup reopens only when macOS forgot an answer, never for one left unanswered
node scripts/check_core_process.mjs   # the core ending, failing to start or refusing input is one "stopped", never an error box
```

`node scripts/snapshots.mjs` also runs the card on a scripted pointer (`caption-follow`): it must
move, never sit under the pointer or off the screen, and hold still while a card waits. And
(`caption-grab`): it must keep following while the pointer moves beside it, and stop for good once
the pointer heads for it. `caption-first-line` checks that the agent's first line is read while its
step still runs. `caption-dictation` feeds words as if dictated and checks the app types them (stand-in
keyboard); `caption-dictation-refused` gives Hope's own window the keyboard: nothing typed, and the
card says why in one sentence.

UI snapshots without showing a window (no tray, hotkey or notifications in this mode):

```sh
HOPE_DATA_DIR=$(mktemp -d) HOPE_APPROVAL_MIN_MS=0 HOPE_SNAPSHOT=out.png \
  HOPE_SNAPSHOT_SCRIPT=scripts/snap/approval.js bunx electron .
# the answer card: add HOPE_SNAPSHOT_VIEW=caption and use scripts/snap/caption.js or caption-approval.js
# following a scripted pointer: also HOPE_SNAPSHOT_FOLLOW=1 with scripts/snap/caption-follow.js (numbers in the log)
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
letter cases of Hope's folder (macOS and Windows disks ignore case) and, on Windows, for
`\`-style paths. On all three (Linux under X11) it uses the machine's own clipboard through the core
and the app (`scripts/check_clipboard_live.mjs`, which refuses to run anywhere but CI): made-up text,
a copy read back by another app, and a made-up password with each of that system's hidden marks.

## Every window, drawn hidden

The same pages on every system (drawn hidden, never a screen capture; every system on the plain card so they compare):

```sh
node scripts/snapshots.mjs out                  # this system; Linux: xvfb-run -a node scripts/snapshots.mjs out
node scripts/snapshots.mjs out win32            # on a Mac: draw the Windows version of the pages
python3 scripts/compare_snapshots.py out darwin out win32   # same parts, places and colours?
```

## In CI

`.github/workflows/ci.yml` runs these on macOS, Windows and Linux for every pull request and push to main, and fails if Windows or Linux draw differently from macOS. The Wayland jobs check the desktop's remote-desktop box, the screen, clicks and typing under GNOME, and GNOME 49 on Fedora 43.
