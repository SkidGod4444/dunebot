# Developing Dune Bot

Building, running and packaging it, and how the parts fit. Tests: [testing.md](testing.md). Releases: [releasing.md](releasing.md).

## Prerequisites

- [Bun](https://bun.sh) 1.4 or later, Node.js 22, Rust (stable, via rustup) and Python 3 (the end-to-end tests).
- macOS: Xcode's command line tools. Linux: the packages CI installs (`.github/workflows/ci.yml`, "Linux packages"). Windows: LLVM, for the speech-to-text build.
- codemax with `serve`, to run real agents (below). The test agent (`echo`) needs nothing.

## Run it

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

## How it fits together

| Part | Language | Job |
|---|---|---|
| `core/` | Rust | Owns everything: chats, approvals, permissions, the activity log, the tool endpoint, starting agents |
| `electron/` | JS | Starts the core, passes calls and events to the window. No logic. |
| `ui/` | React + Tailwind | Draws what the core says. Sends only ids and choices. |
| `agent-host/` | JS (Vercel AI SDK) | Dune Bot's own agent for Claude and OpenAI API keys. The core asks for one per chat (`core/src/api_agent.rs`); the app starts it in an Electron utility process (`electron/api-agent.mjs`), hands it the key, and it connects back to the core on a one-time loopback port and token. It speaks the same lines as `codemax serve`, and its only tools are the chat's tool endpoint. |
| `native/` | Rust (napi) | The mouse and keyboard (Quartz on macOS, SendInput on Windows, XTest on Linux), and where the computer is (Location Services, Windows.Devices.Geolocation, the Linux desktop's Location portal). macOS also: notification permission, window appearance, the glass's corners, Screen Recording access |

Agents run in codemax's `mcp-only` policy: their own file and shell tools are refused, so their only
way to act is Dune Bot's tools (`tools::list_for` in `core/src/tools.rs`: commands, files, past
chats, the screen, the mouse and keyboard, where the computer is, the clipboard and selection,
quick reminders, the Mac's apps, and connected accounts), served on a loopback port with a separate
token per chat (`core/src/mcp.rs`). Each call goes through the same gate (`core/src/policy.rs`). Agents are told to write one short line saying what they're doing before they use a tool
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

**Look:** dark by default; Light or Match the system in Settings › Look (pref `look.theme`). On macOS 26+ the bar, setup and the history
sidebar sit on Apple's Liquid Glass (`NSGlassEffectView`), added by the
[`electron-liquid-glass`](https://github.com/Meridius-Labs/electron-liquid-glass) package (pinned to
1.1.1; we also pin `node-gyp-build`, which it loads but doesn't list). The glass is Apple's Control
Center style, tinted toward the page colour; the page paints its own solid fill over it
(`--dm-fill` in `ui/src/styles.css`), so nothing behind shows through and the glass adds its lit
edge. Older macOS gets the system blur. Fonts: Geist, Geist Mono and Geist Pixel, from the `geist`
package. The addon in `native/` sets the glass's own corner radius in place (the package only clips
it, which leaves the edge light on square-ish corners) and logs what macOS made of the glass, so a
style that silently stopped working shows up in the log. It links with `-fixup_chains`, and
`bun run native` checks the result: Xcode 27's linker can write a library dyld refuses
("mis-aligned LINKEDIT string pool") when the import count is odd, so it rebuilds with
`--cfg dunebot_pad`, which adds one. It also replaces the file rather than writing over it (macOS
kills a process that loads changed bytes at a path a running app has loaded).

## Replies

Agent replies are plain Markdown, drawn by AI Elements' `MessageResponse` (Streamdown with its code
highlighting; `ui/src/reply.tsx`). A reply is untrusted text, so three things differ from Streamdown
as it ships:

- HTML is shown as written, never drawn, so `Array<string>` or `<div>` in prose keeps every word;
- pictures are never loaded (they show as "Image blocked");
- links may only be web pages (open in your browser) or email addresses (open a new mail).

Streamed text is shown at a steady pace (`ui/src/smooth.ts`). The answer card uses the same renderer;
only the words are read aloud (no code, paths, links or tags; up to three sentences for each part of
the turn). Try it with the test agent: `stream` and `markdown`.

## Package it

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

## Linux on ARM with GCC 12

On Debian 12 in Docker on a Mac, for example, whisper.cpp's "native" CPU setting
fails to compile. Build with `GGML_NATIVE=OFF GGML_CPU_ARM_ARCH=armv8.2-a+fp16+dotprod`.
