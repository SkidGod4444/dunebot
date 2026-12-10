//! Voice through hope-server (Hope's AI): in a build that has the server, Sarvam and Deepgram are
//! reached through it, on Hope's own accounts, and paid from the user's Hope credits. The user's own
//! voice keys aren't used then (they stay saved).
//!
//! The server knows who's asking from a Clerk session token, which only the app can mint
//! (electron/hope-server.mjs). The core asks for one at each request (`hope.token`, answered with
//! `hope.tokenResult`), uses it for that request only, and never stores or logs it: a token lasts a
//! minute and can spend credits.
//!
//! A refusal from the server (no credits, no plan, signed out) is said in the server's own words,
//! isn't tried on the other voice, and holds for a minute: the sentences after it don't each ask
//! again (the card reads them with this computer's voice).
use std::{
    collections::HashMap,
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};

use anyhow::anyhow;
use serde_json::{json, Value};

use crate::protocol::Out;

/// How long a request waits for the app to hand over a token: more than the app's worst case (two
/// calls to Clerk of 8 s each).
const TOKEN_WAIT: Duration = Duration::from_secs(20);
/// How long a refusal from the server holds before voice asks it again.
const REFUSAL_HOLDS: Duration = Duration::from_secs(60);

pub const SIGN_IN: &str = "Sign in to Hope (Settings › Account) to use Hope's voice.";
pub const UNREACHABLE: &str = "Hope couldn't reach its sign-in service to check your account. Check your connection and try again.";

/// A refusal from hope-server, in its own words: shown as it is. It holds (`refused`), so the
/// other voice isn't asked either.
#[derive(Debug)]
pub struct Refused(pub String);
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Refused {}

/// Whether an error is the server's refusal (or no sign-in to ask it with).
pub fn is_refusal(e: &anyhow::Error) -> bool {
    e.downcast_ref::<Refused>().is_some()
}

/// Where a voice request goes and what it carries: the user's own key, or hope-server and a token.
pub enum Access {
    Own(String),
    Hope { base: String, token: String },
}

impl Access {
    /// The secret this request carries, to keep out of any error text.
    pub fn secret(&self) -> &str {
        match self {
            Access::Own(k) => k,
            Access::Hope { token, .. } => token,
        }
    }
}

struct Answer {
    token: Option<String>,
    reason: Option<String>,
}

pub struct HopeVoice {
    out: Out,
    /// The server's address, from the app (`hope.voice`); None: voice uses the user's own keys.
    url: Mutex<Option<String>>,
    /// Whether someone is signed in, as the app last said; None: it hasn't said yet (voice tries,
    /// and the token request says).
    signed_in: Mutex<Option<bool>>,
    waiting: Mutex<HashMap<String, mpsc::SyncSender<Answer>>>,
    refused: Mutex<Option<(Instant, String)>>,
    /// TOKEN_WAIT (a test of the app not answering sets less).
    token_wait: Duration,
}

impl HopeVoice {
    pub fn new(out: Out) -> Self {
        HopeVoice {
            out,
            url: Mutex::new(None),
            signed_in: Mutex::new(None),
            waiting: Mutex::new(HashMap::new()),
            refused: Mutex::new(None),
            token_wait: TOKEN_WAIT,
        }
    }

    /// `hope.voice` from the app: {"url": "https://…" | null, "signedIn": true | false | null}. A new
    /// word from the app (signed in or out, a plan started) lets voice ask the server again.
    pub fn set(&self, p: &Value) -> anyhow::Result<Value> {
        let url = match p.get("url") {
            None | Some(Value::Null) => None,
            Some(Value::String(u)) => Some(server_url(u).ok_or_else(|| anyhow!("not a server address Hope uses"))?),
            Some(_) => anyhow::bail!("url: a string or null"),
        };
        *self.url.lock().unwrap() = url;
        *self.signed_in.lock().unwrap() = p.get("signedIn").and_then(Value::as_bool);
        *self.refused.lock().unwrap() = None;
        Ok(json!({ "ok": true }))
    }

    /// Lets the next request ask the server again (the account changed).
    pub fn lift_refusal(&self) {
        *self.refused.lock().unwrap() = None;
    }

    /// The server's address when voice goes through it.
    pub fn base(&self) -> Option<String> {
        self.url.lock().unwrap().clone()
    }

    /// Voice goes through the server, and nobody has said the user is signed out.
    pub fn usable(&self) -> bool {
        self.base().is_some() && *self.signed_in.lock().unwrap() != Some(false)
    }

    /// Where a request goes and with what: the server and a fresh token, or (no server) the user's
    /// own key from `own`. Blocks while the app mints the token (up to 20 s): call it off the async
    /// threads, once per request.
    pub fn access(&self, own: impl FnOnce() -> anyhow::Result<String>) -> anyhow::Result<Access> {
        let Some(base) = self.base() else { return Ok(Access::Own(own()?)) };
        if let Some((at, said)) = self.refused.lock().unwrap().as_ref() {
            if at.elapsed() < REFUSAL_HOLDS {
                return Err(Refused(said.clone()).into());
            }
        }
        Ok(Access::Hope { base, token: self.token()? })
    }

    /// A refusal from the server, from its status and reply. Signed out (401), no credits (402) or
    /// no plan for it (403) hold for a minute and aren't tried on the other voice; anything else
    /// (busy, a provider down) is said, and the other voice may try.
    pub fn refusal(&self, status: u16, body: &str) -> anyhow::Error {
        let said = server_says(body).unwrap_or_else(|| format!("Hope's voice said {status}."));
        if matches!(status, 401..=403) { self.refused(&said) } else { anyhow!(said) }
    }

    /// The server refused (in its own words): later requests are refused here for a minute.
    pub fn refused(&self, said: &str) -> anyhow::Error {
        *self.refused.lock().unwrap() = Some((Instant::now(), said.to_string()));
        Refused(said.to_string()).into()
    }

    fn token(&self) -> anyhow::Result<String> {
        let id = crate::app::new_id();
        let (tx, rx) = mpsc::sync_channel(1);
        self.waiting.lock().unwrap().insert(id.clone(), tx);
        self.out.event("hope.token", json!({ "requestId": id }));
        let answer = rx.recv_timeout(self.token_wait);
        self.waiting.lock().unwrap().remove(&id);
        match answer {
            Ok(Answer { token: Some(t), .. }) => Ok(t),
            Ok(Answer { reason, .. }) if reason.as_deref() != Some("unreachable") => {
                *self.signed_in.lock().unwrap() = Some(false);
                Err(Refused(SIGN_IN.into()).into())
            }
            _ => Err(Refused(UNREACHABLE.into()).into()),
        }
    }

    /// `hope.tokenResult` from the app: {"requestId", "token"} or {"requestId", "reason":
    /// "signed-out" | "unreachable"}.
    pub fn answer(&self, p: &Value) -> anyhow::Result<Value> {
        let id = p.get("requestId").and_then(Value::as_str).unwrap_or("");
        let tx = self.waiting.lock().unwrap().remove(id).ok_or_else(|| anyhow!("no such token request"))?;
        let token = p.get("token").and_then(Value::as_str).filter(|t| !t.is_empty() && t.len() < 8192).map(str::to_string);
        let reason = p.get("reason").and_then(Value::as_str).map(str::to_string);
        if token.is_some() {
            *self.signed_in.lock().unwrap() = Some(true);
        }
        let _ = tx.send(Answer { token, reason });
        Ok(json!({ "ok": true }))
    }
}

/// The server's address as Hope uses it: https, or http to this computer (development); no user,
/// query or fragment; no trailing slash.
fn server_url(raw: &str) -> Option<String> {
    let raw = raw.trim().trim_end_matches('/');
    let (scheme, rest) = raw.split_once("://")?;
    let authority = rest.split('/').next().unwrap_or("");
    let host = if authority.starts_with("[::1]") { "[::1]" } else { authority.split(':').next().unwrap_or("") };
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]");
    let ok = match scheme {
        "https" => !host.is_empty(),
        "http" => local,
        _ => false,
    };
    (ok && !rest.contains(['@', '?', '#', ' '])).then(|| raw.to_string())
}

/// The WebSocket address for a path on the server (https → wss, http → ws).
pub fn ws_url(base: &str, path: &str) -> String {
    let ws = if let Some(rest) = base.strip_prefix("https://") { format!("wss://{rest}") } else { base.replacen("http://", "ws://", 1) };
    format!("{ws}{path}")
}

/// hope-server's sentence in an error reply ({"error":{"message"}}), if it sent one.
pub fn server_says(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    let m = v.pointer("/error/message").and_then(Value::as_str)?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!m.is_empty()).then(|| m.chars().take(300).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hv() -> (std::sync::Arc<HopeVoice>, tokio::sync::mpsc::UnboundedReceiver<String>) {
        let (out, rx) = Out::capture();
        // The app "not answering" test waits this long, not 20 s; every answer here comes at once.
        (std::sync::Arc::new(HopeVoice { token_wait: Duration::from_millis(300), ..HopeVoice::new(out) }), rx)
    }

    #[test]
    fn addresses() {
        assert_eq!(server_url("https://api.example.test/").as_deref(), Some("https://api.example.test"));
        assert_eq!(server_url("http://127.0.0.1:8787").as_deref(), Some("http://127.0.0.1:8787"));
        assert_eq!(server_url("http://localhost:8787/hope").as_deref(), Some("http://localhost:8787/hope"));
        for bad in ["http://api.example.test", "ftp://x.test", "https://u:p@x.test", "https://x.test/?a=1", "x.test"] {
            assert_eq!(server_url(bad), None, "{bad}");
        }
        assert_eq!(ws_url("https://api.example.test", "/v1/x"), "wss://api.example.test/v1/x");
        assert_eq!(ws_url("http://127.0.0.1:8787", "/v1/x"), "ws://127.0.0.1:8787/v1/x");
        assert_eq!(server_says(r#"{"error":{"message":"You're out of  credits."}}"#).as_deref(), Some("You're out of credits."));
        assert_eq!(server_says(r#"{"error":"x"}"#), None);
    }

    #[tokio::test]
    async fn no_server_own_key_and_nothing_asked() {
        let (h, mut rx) = hv();
        assert!(!h.usable());
        let a = h.access(|| Ok("own-key".into())).unwrap();
        assert!(matches!(a, Access::Own(k) if k == "own-key"));
        assert!(rx.try_recv().is_err(), "no token asked without a server");
    }

    #[tokio::test]
    async fn a_token_per_request_from_the_app() {
        let (h, mut rx) = hv();
        h.set(&json!({ "url": "https://api.example.test", "signedIn": null })).unwrap();
        assert!(h.usable(), "not known yet: voice tries");
        for n in 0..2 {
            let h2 = h.clone();
            let got = std::thread::spawn(move || h2.access(|| panic!("never the own key")).map(|a| a.secret().to_string()));
            let ev: Value = serde_json::from_str(&rx.recv().await.unwrap()).unwrap();
            assert_eq!(ev["event"], "hope.token");
            h.answer(&json!({ "requestId": ev["requestId"], "token": format!("tok-{n}") })).unwrap();
            assert_eq!(got.join().unwrap().unwrap(), format!("tok-{n}"));
        }
        assert!(h.answer(&json!({ "requestId": "nope", "token": "x" })).is_err());
    }

    #[tokio::test]
    async fn no_token_says_why_and_a_refusal_holds() {
        let (h, mut rx) = hv();
        h.set(&json!({ "url": "https://api.example.test", "signedIn": true })).unwrap();
        for (reason, want) in [("unreachable", UNREACHABLE), ("signed-out", SIGN_IN)] {
            let h2 = h.clone();
            let got = std::thread::spawn(move || h2.access(|| unreachable!()).err().unwrap());
            let ev: Value = serde_json::from_str(&rx.recv().await.unwrap()).unwrap();
            h.answer(&json!({ "requestId": ev["requestId"], "reason": reason })).unwrap();
            let e = got.join().unwrap();
            assert!(is_refusal(&e) && e.to_string() == want, "{e}");
        }
        assert!(!h.usable(), "signed out: off until the app says otherwise");
        // The app not answering in time: out of reach, not "sign in".
        h.set(&json!({ "url": "https://api.example.test", "signedIn": true })).unwrap();
        let e = std::thread::spawn({
            let h = h.clone();
            move || h.access(|| unreachable!()).err().unwrap()
        })
        .join()
        .unwrap();
        assert_eq!(e.to_string(), UNREACHABLE);
        // A refusal from the server holds: nothing is asked, the same words come back.
        while rx.try_recv().is_ok() {}
        let _ = h.refused("You're out of Hope credits.");
        let e = h.access(|| unreachable!()).err().unwrap();
        assert!(is_refusal(&e) && e.to_string() == "You're out of Hope credits.");
        assert!(rx.try_recv().is_err(), "no token asked while a refusal holds");
        // A new word from the app (a plan started, signed in again) clears it.
        h.set(&json!({ "url": "https://api.example.test", "signedIn": true })).unwrap();
        let h2 = h.clone();
        let got = std::thread::spawn(move || h2.access(|| unreachable!()).is_ok());
        let ev: Value = serde_json::from_str(&rx.recv().await.unwrap()).unwrap();
        h.answer(&json!({ "requestId": ev["requestId"], "token": "t" })).unwrap();
        assert!(got.join().unwrap());
    }
}

/// The core's voice through a stand-in for hope-server (HTTP and WebSocket on this computer), with
/// this test playing the app: a token for each request, the paths, fields and headers the server
/// takes, its refusals in its own words (before a stream opens, and 4402 mid-answer), a refusal
/// that holds and isn't tried on the other voice, and the user's own keys never sent.
#[cfg(test)]
mod through_server {
    use super::*;
    use crate::app::App;
    use futures_util::{SinkExt, StreamExt};
    use std::sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio_tungstenite::tungstenite::{
        handshake::server::{ErrorResponse, Request, Response},
        http,
        protocol::{frame::coding::CloseCode, CloseFrame},
        Message,
    };

    const OUT_OF_CREDITS: &str = "You're out of Hope credits. Add a card in Settings › Account to keep going.";
    const OWN_SARVAM: &str = "ownSarvamKey_made_up_123456";
    const OWN_DEEPGRAM: &str = "ownDeepgramKey_made_up_1234567";

    #[derive(Clone, Debug)]
    struct Req {
        method: String,
        target: String,
        auth: String,
        /// The whole request as text (headers, body, or a stream's messages): no own key in it.
        text: String,
    }

    #[derive(Default)]
    struct Server {
        seen: Mutex<Vec<Req>>,
        deepgram_402: AtomicBool,
        refuse_streams: AtomicBool,
    }

    impl Server {
        fn seen(&self) -> Vec<Req> {
            self.seen.lock().unwrap().clone()
        }
    }

    async fn start() -> (String, Arc<Server>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let st = Arc::new(Server::default());
        let s = st.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let s = s.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 8192];
                    // Look at the request's head without taking it: a WebSocket's goes to tungstenite.
                    let n = loop {
                        let n = stream.peek(&mut buf).await.unwrap_or(0);
                        if n == 0 || n == buf.len() || buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
                            break n;
                        }
                        tokio::time::sleep(Duration::from_millis(5)).await;
                    };
                    if String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase().contains("upgrade: websocket") {
                        stream_reply(stream, s).await;
                    } else {
                        http_reply(stream, s).await;
                    }
                });
            }
        });
        (base, st)
    }

    async fn http_reply(mut stream: TcpStream, st: Arc<Server>) {
        let mut data = Vec::new();
        let mut chunk = [0u8; 65536];
        let head_end = loop {
            let n = stream.read(&mut chunk).await.unwrap_or(0);
            if n == 0 {
                return;
            }
            data.extend_from_slice(&chunk[..n]);
            if let Some(i) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                break i + 4;
            }
        };
        let head = String::from_utf8_lossy(&data[..head_end]).to_string();
        let header = |name: &str| {
            head.lines().find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_string())).unwrap_or_default()
        };
        let length: usize = header("content-length").parse().unwrap_or(0);
        while data.len() < head_end + length {
            let n = stream.read(&mut chunk).await.unwrap_or(0);
            if n == 0 {
                break;
            }
            data.extend_from_slice(&chunk[..n]);
        }
        let mut first = head.lines().next().unwrap_or("").split(' ');
        let (method, target) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
        st.seen.lock().unwrap().push(Req { method, target: target.clone(), auth: header("authorization"), text: String::from_utf8_lossy(&data).to_string() });
        let (status, body): (u16, Vec<u8>) = match target.split('?').next().unwrap_or("") {
            "/v1/voice/sarvam/text-to-speech" => (200, br#"{"audios":["QUJDRA=="]}"#.to_vec()),
            "/v1/voice/sarvam/speech-to-text" => (200, br#"{"transcript":"part","language_code":"en-IN"}"#.to_vec()),
            "/v1/voice/deepgram/speak" if st.deepgram_402.load(Ordering::SeqCst) => {
                (402, json!({ "error": { "message": OUT_OF_CREDITS } }).to_string().into_bytes())
            }
            "/v1/voice/deepgram/speak" => (200, vec![7u8; 128]),
            _ => (404, br#"{"error":{"message":"no such route"}}"#.to_vec()),
        };
        let head = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
        let _ = stream.write_all(head.as_bytes()).await;
        let _ = stream.write_all(&body).await;
    }

    async fn stream_reply(stream: TcpStream, st: Arc<Server>) {
        let seen = Arc::new(Mutex::new(None::<Req>));
        let (s2, seen2) = (st.clone(), seen.clone());
        let ws = tokio_tungstenite::accept_hdr_async(stream, move |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
            let auth = req.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
            let all = format!("{:?}", req.headers());
            *seen2.lock().unwrap() = Some(Req { method: "GET".into(), target: req.uri().to_string(), auth, text: all });
            if s2.refuse_streams.load(Ordering::SeqCst) {
                s2.seen.lock().unwrap().push(seen2.lock().unwrap().clone().unwrap());
                let body = json!({ "error": { "message": OUT_OF_CREDITS } }).to_string();
                return Err(http::Response::builder().status(402).header("content-type", "application/json").body(Some(body)).unwrap());
            }
            Ok(resp)
        })
        .await;
        let Ok(mut ws) = ws else { return };
        let sarvam = seen.lock().unwrap().as_ref().is_some_and(|r| r.target.contains("/sarvam/"));
        let mut messages = String::new();
        while let Some(Ok(m)) = ws.next().await {
            if let Message::Text(t) = &m {
                messages.push_str(t.as_str());
                messages.push('\n');
                // The end of a sentence: one piece of sound, then the credits run out (4402).
                if t.as_str().contains(r#""type":"flush""#) || t.as_str().contains(r#""type":"Flush""#) {
                    let sound = if sarvam { Message::text(r#"{"type":"audio","data":{"audio":"QUJD"}}"#) } else { Message::binary(vec![1u8; 64]) };
                    let _ = ws.send(sound).await;
                    let _ = ws.send(Message::Close(Some(CloseFrame { code: CloseCode::from(4402), reason: OUT_OF_CREDITS.into() }))).await;
                }
            }
            if m.is_close() {
                break;
            }
        }
        let mut r = seen.lock().unwrap().clone().unwrap();
        r.text.push_str(&messages);
        st.seen.lock().unwrap().push(r);
    }

    /// The app: answers every token request with a new token, and passes the core's other events on.
    fn play_the_app(app: Arc<App>, mut out: tokio::sync::mpsc::UnboundedReceiver<String>) -> (tokio::sync::mpsc::UnboundedReceiver<Value>, Arc<AtomicUsize>) {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let asked = Arc::new(AtomicUsize::new(0));
        let n = asked.clone();
        tokio::spawn(async move {
            while let Some(line) = out.recv().await {
                let v: Value = serde_json::from_str(&line).unwrap();
                if v["event"] == "hope.token" {
                    let k = n.fetch_add(1, Ordering::SeqCst) + 1;
                    app.hope_voice.answer(&json!({ "requestId": v["requestId"], "token": format!("tok-{k}") })).unwrap();
                } else {
                    let _ = tx.send(v);
                }
            }
        });
        (rx, asked)
    }

    async fn event(rx: &mut tokio::sync::mpsc::UnboundedReceiver<Value>, what: impl Fn(&Value) -> bool) -> Value {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let v = rx.recv().await.expect("the core stopped");
                if what(&v) {
                    return v;
                }
            }
        })
        .await
        .expect("no such event in 10 s")
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn voice_through_hope_server() {
        let (base, server) = start().await;
        let dir = std::env::temp_dir().join(format!("hope-voice-{}", crate::app::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = crate::store::Store::open(&dir.join("t.db")).unwrap();
        let (out, rx) = Out::capture();
        let app = Arc::new(App::new(out, store, dir));
        let (mut events, asked) = play_the_app(app.clone(), rx);
        // The user's own keys are still saved: they're never sent once the build has the server.
        app.sarvam.set_key(Some(OWN_SARVAM.into())).unwrap();
        app.deepgram.set_key(Some(OWN_DEEPGRAM.into())).unwrap();
        let call = |m: &'static str, p: Value| {
            let app = app.clone();
            async move { crate::protocol::handle(&app, m, &p).await }
        };
        call("hope.voice", json!({ "url": base, "signedIn": true })).await.unwrap();

        // A Hindi sentence read whole: Sarvam through the server, a token of its own.
        let r = call("voice.say", json!({ "text": "नमस्ते दुनिया" })).await.unwrap();
        assert_eq!(r["audio"], "QUJDRA==");
        let tts = server.seen().pop().unwrap();
        assert_eq!((tts.method.as_str(), tts.target.as_str(), tts.auth.as_str()), ("POST", "/v1/voice/sarvam/text-to-speech", "Bearer tok-1"));
        assert!(tts.text.contains(r#""model":"bulbul:v4-flash""#) && !tts.text.to_ascii_lowercase().contains("api-subscription-key"));

        // 35 s of speech goes in two parts: a token for each.
        let audio: Vec<f32> = (0..crate::voice::RATE as usize * 35).map(|i| ((i as f32) * 0.05).sin() * 0.3).collect();
        let a = app.clone();
        let (text, _) = tokio::task::spawn_blocking(move || a.sarvam.transcribe(&audio, crate::sarvam::Words::AsSaid)).await.unwrap().unwrap();
        assert_eq!(text, "part part");
        let stt: Vec<Req> = server.seen().into_iter().filter(|r| r.target == "/v1/voice/sarvam/speech-to-text").collect();
        assert_eq!(stt.iter().map(|r| r.auth.as_str()).collect::<Vec<_>>(), ["Bearer tok-2", "Bearer tok-3"]);
        assert!(stt.iter().all(|r| r.text.contains("saaras:v4") && r.text.contains("codemix")));

        // English read whole: Deepgram through the server, which refuses (no credits): its words,
        // and Sarvam isn't tried instead.
        server.deepgram_402.store(true, Ordering::SeqCst);
        let before = server.seen().len();
        let e = call("voice.say", json!({ "text": "Hello there." })).await.unwrap_err();
        assert_eq!(e.to_string(), OUT_OF_CREDITS);
        let after = server.seen();
        assert_eq!(after.len(), before + 1);
        assert_eq!(after.last().unwrap().target, "/v1/voice/deepgram/speak?model=aura-2-thalia-en&encoding=mp3");
        // The refusal holds: the next sentence isn't sent, nor a token asked for.
        let tokens = asked.load(Ordering::SeqCst);
        let e = call("voice.say", json!({ "text": "नमस्ते" })).await.unwrap_err();
        assert_eq!(e.to_string(), OUT_OF_CREDITS);
        assert_eq!((server.seen().len(), asked.load(Ordering::SeqCst)), (before + 1, tokens));
        // Dictation while it holds: this computer's model doesn't listen instead; the server's words.
        let a = app.clone();
        let speech: Vec<f32> = (0..32_000).map(|i| ((i as f32) * 0.05).sin() * if (i / 8_000) % 2 == 0 { 0.3 } else { 0.001 }).collect();
        let heard = tokio::task::spawn_blocking(move || crate::voice::transcribe(&a, &speech, 16_000, crate::sarvam::Words::AsSaid)).await.unwrap().unwrap();
        assert_eq!(heard, (String::new(), Some(OUT_OF_CREDITS)));
        assert_eq!(server.seen().len(), before + 1, "nothing sent");

        // A new word from the app (a card added): a stream. It connects to Deepgram's voice; the
        // first sentence is Hindi, so it moves to Sarvam's, set up and sent; a piece of sound comes,
        // then the credits run out mid-answer (4402): the stream ends saying so.
        server.deepgram_402.store(false, Ordering::SeqCst);
        call("hope.voice", json!({ "url": base, "signedIn": true })).await.unwrap();
        let id = call("voice.streamOpen", json!({})).await.unwrap()["stream"].as_str().unwrap().to_string();
        event(&mut events, |v| v["event"] == "voice.stream" && v["state"] == "open").await;
        call("voice.streamSay", json!({ "stream": id, "text": "नमस्ते दुनिया" })).await.unwrap();
        let sound = event(&mut events, |v| v["event"] == "voice.audio").await;
        assert_eq!((sound["stream"].as_str(), sound["audio"].as_str()), (Some(id.as_str()), Some("QUJD")));
        let end = event(&mut events, |v| v["event"] == "voice.stream" && v["stream"] == id.as_str() && v["state"] != "open").await;
        assert_eq!((end["state"].as_str(), end["message"].as_str()), (Some("error"), Some(OUT_OF_CREDITS)));
        tokio::time::sleep(Duration::from_millis(200)).await;
        let streams: Vec<Req> = server.seen().into_iter().filter(|r| r.method == "GET").collect();
        assert_eq!(streams.len(), 2, "{streams:?}");
        assert_eq!(streams.iter().map(|r| r.target.as_str()).collect::<std::collections::HashSet<_>>(), [
            "/v1/voice/deepgram/speak?model=aura-2-thalia-en&encoding=linear16&sample_rate=24000",
            "/v1/voice/sarvam/text-to-speech/ws?model=bulbul:v4-flash",
        ].into_iter().collect());
        assert!(streams.iter().all(|r| r.auth.starts_with("Bearer tok-")) && streams[0].auth != streams[1].auth, "a token per connection");
        let sarvam = streams.iter().find(|r| r.target.contains("/sarvam/")).unwrap();
        assert!(sarvam.text.contains(r#""type":"config""#) && sarvam.text.contains("नमस्ते दुनिया"), "{}", sarvam.text);

        // Refused before the stream opens (402 on the handshake): its words too.
        call("hope.voice", json!({ "url": base, "signedIn": true })).await.unwrap();
        server.refuse_streams.store(true, Ordering::SeqCst);
        let id = call("voice.streamOpen", json!({})).await.unwrap()["stream"].as_str().unwrap().to_string();
        let end = event(&mut events, |v| v["event"] == "voice.stream" && v["stream"] == id.as_str()).await;
        assert_eq!((end["state"].as_str(), end["message"].as_str()), (Some("error"), Some(OUT_OF_CREDITS)));

        // The user's own keys never went anywhere; no token came back out to the app's windows.
        for r in server.seen() {
            assert!(!r.text.contains(OWN_SARVAM) && !r.text.contains(OWN_DEEPGRAM) && !r.auth.contains("own"), "{r:?}");
        }
        while let Ok(v) = events.try_recv() {
            assert!(!v.to_string().contains("tok-"), "{v}");
        }
    }
}
