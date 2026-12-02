//! The front tab of the user's browser (Safari, Chrome or Brave on this Mac): its address and
//! title, never the page itself. Only once the user says "this page", "this tab", "this site" or
//! names the browser in the chat (asked.rs; the user's choice, 2026-12-02).
//!
//! Through each browser's own scripting (osascript, JavaScript for Automation), so macOS asks once
//! per browser ("Dunebot wants to control Safari"). Page text would need "Allow JavaScript from
//! Apple Events" in Chrome and Brave, which Dune Bot never turns on, and Safari's text wasn't tried
//! (the user skipped that check), so none of them gives text.
//!
//! Which browser: the one named, else the one in front (asking from the bar gives the keyboard
//! back to the app the user was in, so their browser is in front), else the only one open. Two
//! open and neither in front: the agent asks. A browser that isn't open is never started. Chrome
//! and Brave say when a window is incognito, and those are refused; Safari doesn't say whether a
//! window is private (unmeasured), which Permissions tells the user.
//!
//! The address can carry a sign-in token, so it reaches only the agent: never the activity log,
//! the core's log or a phone card.

use serde_json::{json, Value};

use super::{fenced, jxa_as, notes::one_line};
use crate::{app::App, asked::MacApp, policy::Action, store::Thread};

pub const TAB: &str = "read_browser_tab";

/// (key, the name the user knows, bundle id).
const BROWSERS: [(&str, &str, &str); 3] = [("safari", "Safari", "com.apple.Safari"), ("chrome", "Chrome", "com.google.Chrome"), ("brave", "Brave", "com.brave.Browser")];

const MAX_URL: usize = 2_000;
const MAX_TITLE: usize = 300;

pub fn owns(name: &str) -> bool {
    name == TAB
}

pub fn tools() -> Vec<Value> {
    vec![json!({
        "name": TAB,
        "description": "The address and title of the front tab in the user's web browser on this Mac (Safari, Chrome or Brave), never the page's text. Only when the user asked about \"this page\", \"this tab\", \"this site\" or named the browser in this conversation; otherwise it's refused and you say how to ask. Without `browser`: the browser in front, else the only one open; if two are open, ask the user which. Never reads an incognito window in Chrome or Brave. Safari doesn't say whether a window is private, so a private Safari window's tab can be read: don't tell the user otherwise. Never opens a browser. To know what the page says, ask the user to paste it, or fetch the address yourself if it's a public page.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "browser": { "type": "string", "enum": ["Safari", "Chrome", "Brave"], "description": "Which browser (optional)" }
            }
        }
    })]
}

pub async fn call(app: &App, thread: &Thread, name: &str, args: &Value) -> Result<String, String> {
    match name {
        TAB => tab(app, thread, args).await,
        _ => Err(format!("Dune Bot has no tool named \"{name}\".")),
    }
}

fn name_of(key: &str) -> &'static str {
    BROWSERS.iter().find(|b| b.0 == key).map(|b| b.1).unwrap_or("the browser")
}

/// The browser named by the agent, as a key.
fn key_of(named: &str) -> Result<Option<&'static str>, String> {
    let n = named.trim().to_lowercase();
    if n.is_empty() {
        return Ok(None);
    }
    let n = n.trim_start_matches("google ").trim_end_matches(" browser");
    BROWSERS.iter().find(|b| b.0 == n).map(|b| Some(b.0)).ok_or_else(|| "Dune Bot reads only Safari, Chrome and Brave: give one of those, or leave browser out.".into())
}

/// Which browser to read: the one named (it must be open), else the one in front, else the only
/// one open. Refusals name only browsers, never a page.
fn pick(named: Option<&'static str>, running: &[String], front: Option<&str>) -> Result<&'static str, String> {
    let open = |k: &str| running.iter().any(|r| r == k);
    if let Some(k) = named {
        return if open(k) { Ok(k) } else { Err(format!("{} isn't open, and Dune Bot doesn't open it. Ask the user to.", name_of(k))) };
    }
    if let Some(f) = front.and_then(|f| BROWSERS.iter().find(|b| b.0 == f)).filter(|b| open(b.0)) {
        return Ok(f.0);
    }
    let all: Vec<&'static str> = BROWSERS.iter().filter(|b| open(b.0)).map(|b| b.0).collect();
    match all.as_slice() {
        [] => Err("No browser Dune Bot can read is open (Safari, Chrome or Brave). Ask the user to open the page there.".into()),
        [one] => Ok(one),
        many => Err(format!(
            "{} are open and neither is in front, so Dune Bot can't tell which the user means. Ask them, then pass browser.",
            many.iter().map(|k| name_of(k)).collect::<Vec<_>>().join(" and ")
        )),
    }
}

async fn tab(app: &App, thread: &Thread, args: &Value) -> Result<String, String> {
    let named = key_of(args.get("browser").and_then(Value::as_str).unwrap_or(""))?;
    let target = "Browser: the front tab";
    if let Err(why) = crate::asked::check_app(app, &thread.id, MacApp::Browser) {
        app.ledger(&thread.id, Action::BrowserRead, target, "blocked (not asked)", &why);
        return Err(why);
    }
    app.gate(&thread.id, Action::BrowserRead, target, "its address and title").await?;
    let which = jxa_as("your browser", SCRIPT, &json!({ "op": "browser-which" })).await?;
    let running: Vec<String> = which.get("running").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    let front = which.get("front").and_then(Value::as_str);
    let key = pick(named, &running, front)?;
    let name = name_of(key);
    let got = jxa_as(name, SCRIPT, &json!({ "op": "browser-page", "browser": key })).await?;
    if got.get("private").and_then(Value::as_bool) == Some(true) {
        return Err(format!("The front {name} window is incognito: Dune Bot never reads those."));
    }
    if got.get("none").and_then(Value::as_bool) == Some(true) {
        return Err(format!("{name} has no window open."));
    }
    let s = |k: &str| got.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let (title, url) = (one_line(&s("title"), MAX_TITLE), s("url").chars().filter(|c| !c.is_control()).take(MAX_URL).collect::<String>());
    let body = format!("{name}, the front tab:\nTitle: {}\nAddress: {}", if title.is_empty() { "(none)" } else { &title }, if url.is_empty() { "(none)" } else { &url });
    Ok(format!("{}\nDune Bot reads only a tab's address and title, never the page.", fenced(MacApp::Browser, &body)))
}

/// The script osascript runs. Which browsers are open, and which app is in front, come from
/// AppKit (no Apple events, so nothing is started and nothing is asked); then only the browser
/// picked is asked for its front tab. Errors start "DUNEBOT: " (mod.rs `why_as`).
const SCRIPT: &str = r#"
function run(argv) {
  const input = JSON.parse(argv[0]);
  ObjC.import("AppKit");
  const IDS = { safari: "com.apple.Safari", chrome: "com.google.Chrome", brave: "com.brave.Browser" };
  const isOpen = (k) => $.NSRunningApplication.runningApplicationsWithBundleIdentifier(IDS[k]).count > 0;
  if (input.op === "browser-which") {
    let id = "";
    try { id = ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier) || ""; } catch (e) {}
    return JSON.stringify({ running: Object.keys(IDS).filter(isOpen), front: Object.keys(IDS).find((k) => IDS[k] === id) || null });
  }
  if (input.op === "browser-page") {
    const k = input.browser;
    if (!IDS[k]) throw new Error("DUNEBOT: Dune Bot reads only Safari, Chrome and Brave.");
    if (!isOpen(k)) throw new Error("DUNEBOT: That browser isn't open, and Dune Bot doesn't open it.");
    const b = Application(IDS[k]);
    const wins = b.windows;
    if (k === "safari") {
      for (let i = 0; i < wins.length; i++) {
        let t = null;
        try { t = wins[i].currentTab(); } catch (e) { continue; }
        return JSON.stringify({ title: t.name() || "", url: t.url() || "" });
      }
      return JSON.stringify({ none: true });
    }
    if (!wins.length) return JSON.stringify({ none: true });
    const w = wins[0];
    if (w.mode() === "incognito") return JSON.stringify({ private: true });
    const t = w.activeTab();
    return JSON.stringify({ title: t.title() || "", url: t.url() || "" });
  }
  throw new Error("DUNEBOT: unknown request");
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn run(r: &[&str]) -> Vec<String> {
        r.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_browser_named_in_front_or_the_only_one() {
        assert_eq!(pick(Some("chrome"), &run(&["safari", "chrome"]), Some("safari")), Ok("chrome"));
        assert!(pick(Some("brave"), &run(&["safari"]), None).unwrap_err().contains("Brave isn't open"));
        assert_eq!(pick(None, &run(&["safari", "chrome"]), Some("chrome")), Ok("chrome"));
        assert_eq!(pick(None, &run(&["brave"]), None), Ok("brave"));
        assert!(pick(None, &run(&[]), None).unwrap_err().contains("No browser"));
        let two = pick(None, &run(&["safari", "chrome"]), None).unwrap_err();
        assert!(two.contains("Safari and Chrome are open") && two.contains("Ask them"), "{two}");
    }

    #[test]
    fn browser_names() {
        assert_eq!(key_of("Google Chrome"), Ok(Some("chrome")));
        assert_eq!(key_of("Brave Browser"), Ok(Some("brave")));
        assert_eq!(key_of(""), Ok(None));
        assert!(key_of("Firefox").is_err());
    }
}
