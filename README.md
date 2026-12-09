<img src="assets/icon/hope.svg" width="128" height="128" alt="Hope's icon: a white kitten on a black tile">

# Hope

An assistant for your own computer. Ask from a small bar, or hold a key and talk. A coding agent you
already use (Claude Code, Codex, Cursor, OpenCode, Grok or Antigravity) does the work on your
computer, not in a cloud box. The answer appears in a small card by your pointer and is read aloud,
and every action goes through one gate that asks you first when it's risky.

[![CI](https://github.com/SkidGod4444/hope/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SkidGod4444/hope/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/SkidGod4444/hope?include_prereleases&label=release)](https://github.com/SkidGod4444/hope/releases)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)

**[Download](https://github.com/SkidGod4444/hope/releases)** · [Guide](docs/guide.md) ·
[Safety](docs/safety.md) · [Develop](docs/development.md) · [Tests](docs/testing.md)

> **Status: beta.** 0.2.0 is a macOS beta (Apple Silicon and Intel). 0.1.0 is the latest full
> release (macOS on Apple Silicon, Windows and Linux). Rows marked **Beta** in Permissions have so
> far been tried only on test machines.

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Install](#install)
- [First launch and permissions](#first-launch-and-permissions)
- [Use it](#use-it)
- [What agents may do](#what-agents-may-do)
- [Voice](#voice)
- [Your data](#your-data)
- [Troubleshooting](#troubleshooting)
- [Develop](#develop)
- [License](#license)

## What it does

- **Ask or talk, from anywhere.** Tap ⌥⌘ for the bar, hold ⌥⌘ to talk (macOS); Ctrl+Alt+Space on
  Windows and Linux. The answer is read aloud in a card beside your pointer.
- **Dictate into any app.** Hold Right ⌥ (macOS) or Right Ctrl, talk, let go: the words are typed
  where your text cursor is.
- **Uses the agent you have.** codemax, included in every download, runs it with Hope's tools
  only: its own file and shell tools are switched off. Or save your own Anthropic or OpenAI API key
  in Settings › AI, and Hope runs the agent itself: on Claude, Opus 5.5 for your main agent and your
  chats, Sonnet 5.5 or Haiku 5.5 for your bots.
- **Asks before it acts.** Each kind of action is Auto, Ask, Always or Never, and the risky ones show
  a card first ([Safety](docs/safety.md)).
- **Knows your Mac.** Apple Notes, Mail, Calendar, Reminders, Shortcuts, your browser's front tab
  and, if you turn it on, Messages. Each is read only when your own words name it.
- **Connects your accounts.** Slack, Notion, Gmail, Google Calendar, X, and Outlook and OneDrive
  (Beta), each in Permissions › Connectors. Hope talks to each service directly.
- **And more:** your phone through a Telegram bot of your own, bots with their own role and
  limits, scheduled chats, quick reminders, the clipboard and the selected text.

## Requirements

| | |
|---|---|
| **macOS** | 13 or later. Apple Silicon; Intel in the 0.2.0 beta. |
| **Windows** | x64 (0.1.0). Not code-signed yet. |
| **Linux** | x64 (0.1.0). X11; Wayland on GNOME with limits ([Linux](docs/guide.md#linux)). |
| **An agent** | One coding agent installed and signed in (Claude Code, Codex, Cursor, OpenCode, Grok or Antigravity), or your own Anthropic or OpenAI API key, saved in Settings › AI. |
| **Disk** | About 190 MB more for the speech model, downloaded once during setup. |

## Install

| System | Download | Install |
|---|---|---|
| macOS, Apple Silicon | `Hope-<version>-mac-arm64.zip` | Unzip, move `Hope.app` to Applications, open it. Signed and notarized by Apple. |
| macOS, Intel | `Hope-<version>-mac-x64.zip` (0.2.0 beta) | The same. |
| Windows, x64 | `Hope-<version>-windows-x64.zip` (0.1.0) | Unzip anywhere, run `Hope.exe`. If SmartScreen warns, click **More info**, then **Run anyway**. |
| Linux, x64 | `Hope-<version>-linux-x64.tar.gz` (0.1.0) | `tar -xzf` it, then run `Hope-linux-x64/hope`. |

Hope was called Dune Bot up to 0.2.0, so those downloads are named `Dunebot-<version>-…` and hold
`Dunebot.app`, `Dunebot.exe` or `dunebot`.
Coming from Dune Bot: Hope starts fresh, without its chats, settings or saved keys. Quit Dune Bot
(its menu bar icon › Quit) and move `Dunebot.app` to the Trash: Hope doesn't replace it.

Each download has a `.sha256` file next to it. To check one, compare the file's contents with what
`shasum -a 256 <download>` prints (Linux: `sha256sum`; Windows: `Get-FileHash <download>`).

**Updates:** once a day Hope asks GitHub whether a newer full release is out and says so in the
menu bar (the tray) and once as a notification. It never downloads or installs anything by itself,
and it doesn't announce betas. Settings › Updates turns the check off.

## First launch and permissions

Hope has no main window. It lives in the menu bar (the tray on Windows and Linux); on macOS it
shows in the Dock and ⌘-Tab only while its chats window or setup is open. A setup window asks once
for what it needs. Reopen it from the menu bar: **Set up Hope…**.

On macOS:

| Permission | Asked | For |
|---|---|---|
| Microphone | In setup (then it checks sound really arrives) | Talking and dictating |
| Notifications | In setup | Quick reminders, and cards waiting for your OK |
| Desktop, Documents, Downloads | In setup | The agent's file tools |
| Screen Recording | Last in setup; macOS answers it in System Settings, then asks to reopen Hope | `look_at_screen` |
| Accessibility | The first time an agent clicks or types for you, you dictate, or it reads the selected text | The mouse, keyboard and selection |
| Notes, Mail, browsers (Automation); Calendar, Reminders | The first time you ask about them | Those apps |
| Location Services | The first time an agent needs where you are | `find_location` |
| Full Disk Access | Never asked: you give it, only to turn on reading Messages | Messages' history |

Hope never asks for Input Monitoring: the keys are read from the keyboard's state, not by
watching what you type.

## Use it

| | macOS | Windows and Linux |
|---|---|---|
| **Ask** | Tap ⌥⌘ (both, then let go) | Ctrl+Alt+Space |
| **Talk** | Hold ⌥⌘, or the bar's mic button | Hold the bar's mic button |
| **Dictate** | Hold Right ⌥ alone, or ⌃ twice (tap, then hold) | Hold Right Ctrl alone, or Ctrl twice (Linux: X11; GNOME on Wayland has its own shortcut) |
| **Last answer** | Menu bar › Show last answer, or ↑ in the empty bar | The same, in the tray menu |
| **Settings** | ⌘, or menu bar › Settings… | Ctrl+, or tray › Settings… |

- When a request needs work, the agent says what it's doing first, and the card reads that line
  aloud while the work goes on.
- The card and chats show what you said, the answers and cards that need your OK; **Activity**
  lists every step. **Teach a fix** under a failed answer saves what the agent should do next time.
- Say something while an answer is still coming and it waits on the card as "Next: …".
- ⌥⌘ talks to your **main agent**, one conversation until you press **Start fresh**; its OKs are
  for one step at a time.
- **Agents & activity…** in the menu bar opens Agents: each conversation is an agent, with what it's
  doing (needs your OK, working, done), what it asked your bots under it, **Settings** (look, keys,
  AI, voice, updates) and **Permissions** (actions, accounts, phone, bots, what's off limits).
- Your agents as little characters on the screen's edge while they work, need you or have news
  (Settings › Look; not under Wayland yet). Only names and states, never their answers.
- Light or dark: dark by default; Settings › Look, or menu bar › Theme.

Every detail, including the keys' alternatives when another app uses ⌥⌘: [Using Hope](docs/guide.md).

## What agents may do

Agents act only through Hope's tools. Each kind of action has a setting in **Permissions**:
Auto (commands only), Ask, Always or Never.

| Action | Default |
|---|---|
| Run a command | **Auto**: runs without asking unless something in it is risky |
| Create or change a file | **Ask** |
| Read a file, look inside a folder, search your past chats | **Always** |
| Read PDFs and Word files | **Ask** (Beta) |
| Look at your screen | **Always** (macOS asks once for Screen Recording) |
| Find where you are | **Always** (the system asks once) |
| Click, scroll, drag, type and press keys | **Always** (macOS asks once for Accessibility) |
| Your Mac's apps, accounts, clipboard and selection | Read only when your own words name them; adding or changing something in an app or account shows a card first |

Some things no setting lifts: the file tools never touch SSH keys, logins, keychains, browser
profiles, Mail, Notes or Messages data, `.env` files or Hope's own data. An approval card is
single use and can't be clicked in the first half second. Hope never sends email or texts from
Messages, and never deletes a note, an event or a reminder. Every attempt is in the Activity log.

The full rules, action by action: **[Safety](docs/safety.md)**.

## Voice

- **On your computer by default:** speech becomes text with whisper.cpp (English), and answers
  are read with your system's voice.
- **With your own [Sarvam AI](https://www.sarvam.ai) key** (Settings › Voice): English, Hindi and
  other Indian languages, mixed too, heard and read aloud in that language.
- **With a [Deepgram](https://deepgram.com) key too:** English answers in an American voice.

Keys are locked with the system's keychain (Electron `safeStorage`) and handed to the core over its
stdin, never an environment variable, a page or the log. **Settings › Voice › This computer** keeps
voice local even with keys saved. Details: [Voice](docs/guide.md#voice).

## Your data

### Where it lives

| | macOS | Windows | Linux |
|---|---|---|---|
| Chats, settings, approvals | `~/Library/Application Support/Hope` | `%APPDATA%\Hope` | `~/.local/share/Hope` (settings in `~/.config/Hope`) |
| Log (`main.log`) | `~/Library/Logs/Hope` | `%APPDATA%\Hope\logs` | `~/.config/Hope/logs` |

Up to 0.2.0 these folders were named `Dunebot`. Hope never reads or moves them, and keeps agents out
of them; delete them when you no longer want Dune Bot's chats.

Chats are kept in a database and exported as one MDX file per chat in `history/`. The log is
written to record what happened, not what was said: lengths and counts, not words. Hope keeps
nothing in the cloud.

### What goes out

| Goes to | What | When |
|---|---|---|
| The agent you picked, and its provider (Claude Code to Anthropic, Codex to OpenAI, …) | What you ask, Hope's instructions, and what the agent's tools read, see or find for you (notes, mail, events, pictures of your screen, when you ask) | Every chat |
| Anthropic or OpenAI directly, on your account | The same, from Hope's own agent | Chats whose agent is **Claude (your API key)** or **OpenAI (your API key)** |
| Sarvam AI | Your recording, and the words of answers read aloud | With a Sarvam key and Settings › Voice › Sarvam |
| Deepgram | The words of English answers read aloud | With a Deepgram key |
| Slack, Notion, Google, X, Microsoft | Requests for what you ask about that account | Once you connect it |
| Telegram | Messages between you and your bot | Once you pair your phone |
| GitHub (api.github.com) | A request for the newest version number, nothing about you beyond your internet address | Once a day; Settings › Updates › Off sends nothing |
| Apple (macOS's geocoder) | The coordinates, to name the area | When an agent finds where you are, on macOS |
| Hugging Face | A download of the speech model | Once, during setup |

A new chat's first message carries a short record of your chats from the past day (no tool output,
at most about 4,000 characters), so a follow-up in a fresh chat still knows what you meant.

### Uninstall

Quit Hope from the menu bar, delete the app, then delete the data and log folders above. On
macOS, the permissions you gave can be removed in System Settings › Privacy & Security.

## Troubleshooting

| Problem | What to do |
|---|---|
| ⌥⌘ already does something in another app | Pick ⌃⌥, ⌃⌘ or Right ⌘ alone in Settings › Keys (or menu bar › Keys). |
| No Right ⌥ or Right Ctrl on your keyboard | Settings › Keys › Dictation key › **Ctrl twice**: tap Ctrl, then press it again within 0.4 s and hold. |
| Apple's Dictation also starts on Control twice | Change its shortcut in System Settings › Keyboard › Dictation. Settings says when they clash. |
| The agent can't see the screen after you allowed it | Quit and reopen Hope: macOS applies Screen Recording only after a restart. |
| A click or typing does nothing | Turn Hope on in System Settings › Privacy & Security › Accessibility. |
| An agent shows "Not installed" | Install that agent's command-line tool and sign in to it once, then restart Hope. |
| No reminder banners | Turn notifications on for Hope in System Settings › Notifications. Reminders are still kept. |
| Linux: no tray icon on GNOME | Install the AppIndicator extension. On Wayland, the bar opens where the desktop puts it. |
| Something else | Look in `main.log` ([where](#where-it-lives)), then [open an issue](https://github.com/SkidGod4444/hope/issues). Hope keeps what you said or read out of it, but an agent's own messages land there too: read it before attaching it. |

## Develop

```sh
bun install
bun run build     # the Rust core, the addon and the pages
bun run start     # opens Hope (macOS: as "Hope Dev", with its own permissions)
bun run dev       # the same, with hot reload for the pages
bun run test:core # the core's unit tests and a run with the test agent
```

| Part | Language | Job |
|---|---|---|
| `core/` | Rust | Owns everything: chats, approvals, permissions, the activity log, the tool endpoint, starting agents |
| `electron/` | JS | Starts the core, passes calls and events to the windows. No logic. |
| `ui/` | React + Tailwind | Draws what the core says. Sends only ids and choices. |
| `agent-host/` | JS (Vercel AI SDK) | Hope's own agent for a Claude or OpenAI API key, in an Electron utility process |
| `native/` | Rust (napi) | The mouse and keyboard, the selected text, where the computer is; on macOS also Calendar and Reminders (EventKit), notifications, window looks and Screen Recording access |

- [Developing](docs/development.md): prerequisites, running, how it fits together, packaging and signing.
- [Testing](docs/testing.md): every check, all on made-up data, and what CI runs on each system.
- [Releasing](docs/releasing.md): versions, tags and the Mac downloads.

CI runs every check on macOS, Windows and Linux for each pull request.

## License

© 2026 OpenHorizon Labs. Hope is free software under the
[GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only), the same as codemax. You may
use, study, change and share it. If you share a changed copy, or let people use a changed copy over a
network, you must offer them its source under the same license. It comes with no warranty.

The downloads also include:

- [codemax](https://github.com/SkidGod4444/codemax-cli), which runs the agents: AGPL-3.0-only, a
  separate program Hope starts; its source is at that link.
- [electron-liquid-glass](https://github.com/Meridius-Labs/electron-liquid-glass): MIT.
- The [Geist](https://vercel.com/font) fonts: SIL Open Font License 1.1.
- [Electron](https://www.electronjs.org): MIT.

The speech model (whisper `small.en`, MIT) is downloaded from Hugging Face on first use, not shipped.
