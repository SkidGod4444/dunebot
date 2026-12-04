import { ShieldCheck } from "lucide-react";
import { setMode, useStore } from "./store";
import { Segmented, PageShell } from "./ui";
import { Connectors, isConnectorAction } from "./Connectors";
import { BETA_NOTE, BetaPill } from "./Beta";
import { BotsSettings } from "./BotsSettings";
import { PhoneSettings } from "./Phone";

const MODES = [
  ["auto", "Auto"],
  ["always", "Always"],
  ["ask", "Ask me"],
  ["never", "Never"],
] as const;

const PROTECTED = [
  "SSH and GPG keys",
  "Cloud, git and package-manager logins",
  "Keychains and password stores",
  "Browser profiles and cookies",
  "Messages, Mail, Notes, Calendar and Reminders data",
  "iPhone backups",
  "With Full Disk Access: every app's data (Safari, WhatsApp, Telegram…)",
  ".env secret files",
  "Dune Bot's own settings and approvals",
];

export function Permissions() {
  const modes = useStore((s) => s.modes);
  return (
    <PageShell title="Permissions" intro="What agents may do on this computer, with your accounts and from your phone. These apply to every chat. The look, keys and voice are in Settings.">
      <div data-permission-rows className="mt-6 divide-y divide-line rounded-2xl border border-line">
        {modes.filter((r) => !isConnectorAction(r.action) && (!r.mac || window.dunebot.platform === "darwin")).map((r) => (
          <div key={r.action} className="px-4 py-3.5">
          <div className="flex items-center gap-4">
            <span className="flex flex-1 items-center gap-2 text-[15px] font-medium">
              <span>{r.label}</span>
              {r.beta && <BetaPill />}
            </span>
            <Segmented
              label={r.label}
              value={r.mode}
              options={MODES.filter(([k]) => (r.choices ?? ["always", "ask", "never"]).includes(k))}
              onChange={(k) => setMode(r.action, k)}
            />
          </div>
          {r.beta && <p className="mt-1 text-[12px] text-muted">{BETA_NOTE}</p>}
          {r.mode === "auto" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Commands run without asking unless they're risky: deleting or saving files, running code, admin, other apps or the screen, sending data online, changing git, installing. Those ask, and the card says why. Scheduled chats always ask. Always: no cards at all.
            </p>
          )}
          {r.mode === "always" && (r.action === "run-command" || r.action === "write-file") && (
            <p data-always-warning className="mt-1.5 text-[13px] text-ink">
              {r.action === "run-command"
                ? "Always: every command runs without a card, risky ones too (deleting, installing, sending data online)."
                : "Always: files are created and changed without a card (never the off-limits ones below)."}{" "}
              Scheduled chats still ask.
            </p>
          )}
          {r.action === "click" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              A click, scroll or drag where an agent saw something on your screen (a tab, a button, a list): the pointer glides there like a hand. Move the mouse to stop it. Never on Dune Bot itself. {window.dunebot.platform === "darwin" ? "macOS asks once to let Dune Bot control the computer. " : window.dunebot.platform === "linux" ? "Linux: X11 desktops only (Wayland doesn't allow it). " : ""}Scheduled chats always ask.
            </p>
          )}
          {r.action === "type" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Typing and shortcuts in the app you're in, at a person's pace. This can do whatever you could at the keyboard, including Return in Terminal. Move the mouse to stop it. Never into Dune Bot itself. The activity log keeps how many characters, never the text. Scheduled chats always ask.
            </p>
          )}
          {r.action === "notes-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Apple Notes, only when you ask about your notes in a chat ("check my notes"). Never in scheduled chats, never for another bot, and from your phone only with Phone's reading switch on. Locked notes stay locked. macOS asks once to let Dune Bot control Notes.
            </p>
          )}
          {r.action === "notes-write" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">New notes only, shown whole on a card before they're made. Dune Bot never changes, moves or deletes a note.</p>
          )}
          {r.action === "mail-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Apple Mail, every account in it, only when you ask about your own email in a chat ("check my email", "in Apple Mail"; not just "any new emails?"). Never in scheduled chats, never for another bot, and from your phone only with Phone's reading switch on. Searches look at subjects and senders; reading a message doesn't mark it read. Mail must be open.
            </p>
          )}
          {r.action === "messages-read" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Off until you turn it on. iMessage and texts on this Mac, only when you ask about your own messages in a chat ("check my messages", "my texts"). Never from your phone, never in scheduled chats, never for another bot, and Dune Bot can't send a message. Needs Full Disk Access for Dunebot, which also lets commands you allow reach other apps' data (Dune Bot's own file tools still refuse it). Turning this off doesn't take that access away: remove it in System Settings too.{" "}
              <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => window.dunebot.openFullDiskAccess()}>
                Open Full Disk Access
              </button>
            </p>
          )}
          {r.action === "apple-calendar-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Apple Calendar, every calendar it shows (iCloud, Google, work), only when you ask about your calendar, meetings or schedule in a chat ("what's on my calendar tomorrow?"), or a schedule you set up names it ("every morning: what's on my calendar today?"). Never for another bot, and from your phone only with Phone's reading switch on. macOS asks once to let Dune Bot use Calendar.
            </p>
          )}
          {r.action === "apple-calendar-write" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">New events only, shown whole on a card first. Dune Bot never invites anyone, and never changes or deletes an event.</p>
          )}
          {r.action === "reminders-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Apple Reminders, only when you ask about your reminders or to-dos in a chat ("what's on my to-do list?"), or a schedule you set up names them. Never for another bot, and from your phone only with Phone's reading switch on. macOS asks once to let Dune Bot use Reminders.
            </p>
          )}
          {r.action === "reminders-write" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">New reminders only, shown on a card first; one with a time alerts you then. Dune Bot never changes, completes or deletes a reminder.</p>
          )}
          {r.action === "shortcuts-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              The names and folders of your shortcuts in the Shortcuts app, in your own chats, so "turn on the lights" can find "Lights On". Never for a schedule or another bot, and from your phone only with Phone's reading switch on.
            </p>
          )}
          {r.action === "shortcuts-run" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              One shortcut, when your message says "shortcut" or has every word of its name ("turn on the lights" → "Lights On"), after you allow it on a card, every time: a shortcut does whatever it was built to do, and Dune Bot can't see inside it. So there's no "Always", and a schedule can't run one while you're away. Clicks and commands can still open Shortcuts.
            </p>
          )}
          {r.action === "browser-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              The address and title of the front tab in Safari, Chrome or Brave, only when you point at it in a chat ("summarise this page", "what's this site?", "in Safari"). Never the page itself, never an incognito window in Chrome or Brave, and never a browser that isn't open. Safari doesn't say whether a window is private, so a private Safari window's address and title can be read. Never for a schedule or another bot, and from your phone only with Phone's reading switch on. macOS asks once to let Dune Bot control each browser.
            </p>
          )}
          {r.action === "clipboard-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              The text you copied, only when you mention it in a chat ("summarise what I copied", "fix the grammar in my clipboard"). Something a password manager marked hidden is never read, and a picture or files only by their kind and size. Never for a schedule or another bot, and from your phone only with Phone's reading switch on. The activity log keeps only how long it was. If macOS asks whether Dune Bot may paste from other apps, that's this. On Wayland it can see the clipboard only while a Dune Bot window is in front, so when you ask from the bar or a chat window (typed or said), it reads it as your question goes, on Always only. Otherwise it says it couldn't, and you can paste the text into the chat.
            </p>
          )}
          {r.action === "clipboard-write" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              Puts text on your clipboard, replacing what's there, only when you ask in a chat ("copy that", "put the command on my clipboard"), so a web page or a file can't plant something there. Never for a schedule or another bot, and from your phone only with "Let my phone run actions" on. On Ask, the card shows the whole text first. On Wayland it copies only while a Dune Bot window is in front, and can't confirm the copy took, so the text is in its answer too.
            </p>
          )}
          {r.action === "quick-reminders" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              A notification at the time you asked for ("remind me in 20 minutes to stretch", "at 5 pm tell me to call Mum"), titled "Reminder you set", with a copy on your phone when it's paired. Both go out only while this computer is awake and Dune Bot is running; if it's asleep or closed then, you'll see it late, marked missed. Set from your phone too, with no switch needed. Only in your own chats: never for a schedule or another bot, so nothing an agent reads can put one on your screen. Not Apple Reminders: say "Reminders" or a list's name for those.
            </p>
          )}
          {r.action === "documents-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              The words in a PDF, Word, PowerPoint or OpenDocument file, which go to the agent. Never pictures: a scanned PDF has no words to read. On Ask, a card names the file first; "for this chat" lets the rest of that chat read documents without asking again. A command that reads one asks the same way, even with "Run a command" on Always. Never the off-limits places below, and never while "Read a file" is off. From your phone only with "Read my files from my phone" on, and only an OK here lets it read. Other text files go by "Read a file".
            </p>
          )}
          {r.action === "mail-draft" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">Drafts only, shown whole on a card first, then left in Mail's Drafts for you to send. Dune Bot never sends, deletes or moves mail.</p>
          )}
          {r.action === "look-screen" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              A picture of the screen under your pointer, when an agent needs to see it. It goes only to that agent; Dune Bot keeps none. Scheduled chats always ask.
            </p>
          )}
          {r.action === "selection-read" && r.mode !== "never" && (
            <p className="mt-1.5 text-[13px] text-muted">
              The text you've highlighted in the app you're in, and that app's name, only when you point at it in a chat ("explain the text I selected") or say "this" from the bar or by voice. Never a password field, never the window's title or anything else in the app, and nothing is copied: your clipboard stays as it was. To rewrite it in place, the agent types over it (Type). Never for a schedule or another bot, and from your phone only with Phone's reading switch on. On Linux it can be the text you last highlighted in any app.
            </p>
          )}
          </div>
        ))}
      </div>
      <h2 className="mt-8 mb-2.5 text-[12px] font-semibold tracking-[.08em] text-muted uppercase">Connectors</h2>
      <Connectors />
      <h2 className="mt-8 mb-2.5 text-[12px] font-semibold tracking-[.08em] text-muted uppercase">Phone</h2>
      <PhoneSettings />
      <h2 className="mt-8 mb-2.5 text-[12px] font-semibold tracking-[.08em] text-muted uppercase">Bots</h2>
      <BotsSettings />
      <h2 className="mt-8 mb-2.5 text-[12px] font-semibold tracking-[.08em] text-muted uppercase">Off limits to file tools</h2>
      <div className="rounded-2xl bg-side px-4 py-3.5">
        <p className="text-[14px] text-ink/70">Dune Bot's file tools never read or change these, whatever the settings above say:</p>
        <ul className="mt-2 grid gap-1 text-[14px] sm:grid-cols-2">
          {PROTECTED.map((p) => (
            <li key={p} className="flex items-center gap-2">
              <ShieldCheck size={14} className="shrink-0 text-ink" />
              {p}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[13px] text-ink">A command you allow runs with your full access and can reach these. Read command cards before you allow them.</p>
      </div>
    </PageShell>
  );
}
