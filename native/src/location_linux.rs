//! Where this computer is, from the desktop's Location portal (xdg-desktop-portal, which asks
//! GeoClue): on X11 and Wayland alike, from the Wi-Fi networks nearby or, without them, roughly. The
//! desktop may show its own box the first time; GNOME's Settings › Privacy › Location Services must
//! be on. Found on a thread of its own, the session open until `stop` (or 60 s); the area's name
//! isn't looked up (no geocoder here that sends the place nowhere new).
use crate::place::{State, lock, update};
use futures_lite::StreamExt;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use zbus::zvariant::{ObjectPath, OwnedObjectPath, OwnedValue, Value};
use zbus::{Connection, Proxy};

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const LOCATION: &str = "org.freedesktop.portal.Location";
/// The portal's accuracy levels: 5 is exact (the best GeoClue has).
const EXACT: u32 = 5;
/// A run ends by itself after this long, whatever happens.
const LONGEST: Duration = Duration::from_secs(60);

/// Which `start` is current: an older one's thread writes nothing and closes its session.
static RUN: AtomicU64 = AtomicU64::new(0);

/// Changes the state only while this run is still the current one.
fn set(run: u64, f: impl FnOnce(&mut State)) {
    update(|s| {
        if RUN.load(SeqCst) == run {
            f(s);
        }
    });
}

pub fn start() {
    let run = RUN.fetch_add(1, SeqCst) + 1;
    *lock() = Some(State { status: "waiting".into(), ..Default::default() });
    std::thread::spawn(move || {
        let until = Instant::now() + LONGEST;
        // The work, or this run being replaced, stopped or out of time: whichever comes first.
        let ended = async {
            while RUN.load(SeqCst) == run && Instant::now() < until {
                async_io::Timer::after(Duration::from_millis(200)).await;
            }
            Ok::<(), zbus::Error>(())
        };
        let mut session: Option<(Connection, OwnedObjectPath)> = None;
        let result = async_io::block_on(futures_lite::future::or(find(run, &mut session), ended));
        if let Err(e) = result {
            set(run, |s| {
                s.status = "error".into();
                s.message = Some(why(&e));
            });
        }
        // Done with GeoClue: close the session (the desktop's location icon goes).
        if let Some((conn, path)) = session {
            let _ = async_io::block_on(async {
                let s = Proxy::new(&conn, PORTAL, path.as_ref(), "org.freedesktop.portal.Session").await?;
                s.call_method("Close", &()).await.map(|_| ())
            });
        }
    });
}

/// Ends the current run: its thread closes the session within 0.2 s and writes nothing more.
pub fn stop() {
    RUN.fetch_add(1, SeqCst);
}

/// The error as the agent will read it: "no location portal" says more than a D-Bus error name.
fn why(e: &zbus::Error) -> String {
    let text = e.to_string();
    if text.contains("ServiceUnknown") || text.contains("UnknownInterface") || text.contains("UnknownMethod") {
        "this desktop has no location portal (xdg-desktop-portal with GeoClue)".into()
    } else if text.contains("session bus") || text.contains("DBUS_SESSION_BUS_ADDRESS") {
        "no desktop session to ask (no session bus)".into()
    } else {
        format!("the desktop's location portal: {}", text.chars().take(160).collect::<String>())
    }
}

async fn find(run: u64, session: &mut Option<(Connection, OwnedObjectPath)>) -> zbus::Result<()> {
    let conn = Connection::session().await?;
    let portal = Proxy::new(&conn, PORTAL, PORTAL_PATH, LOCATION).await?;
    // The portal names its request after this connection and a token of ours.
    let sender = conn.unique_name().map(|n| n.trim_start_matches(':').replace('.', "_")).unwrap_or_default();
    let token = format!("dunebot{}_{run}", std::process::id());

    let mut options: HashMap<&str, Value> = HashMap::new();
    options.insert("session_handle_token", Value::from(token.as_str()));
    options.insert("accuracy", Value::U32(EXACT));
    options.insert("distance-threshold", Value::U32(0));
    options.insert("time-threshold", Value::U32(0));
    let path: OwnedObjectPath = portal.call("CreateSession", &(options,)).await?;
    *session = Some((conn.clone(), path.clone()));

    // Listen before starting, so neither the answer nor the first position is missed.
    let mut positions = portal.receive_signal("LocationUpdated").await?;
    let request = ObjectPath::try_from(format!("{PORTAL_PATH}/request/{sender}/{token}")).map_err(zbus::Error::from)?;
    let request = Proxy::new(&conn, PORTAL, request, "org.freedesktop.portal.Request").await?;
    let mut answers = request.receive_signal("Response").await?;

    // The desktop may show its own box now (the first time).
    set(run, |s| s.status = "asking".into());
    let mut start: HashMap<&str, Value> = HashMap::new();
    start.insert("handle_token", Value::from(token.as_str()));
    let _: OwnedObjectPath = portal.call("Start", &(&path, "", start)).await?;
    let Some(answer) = answers.next().await else { return Ok(()) };
    let (code, _): (u32, HashMap<String, OwnedValue>) = answer.body().deserialize()?;
    match code {
        0 => set(run, |s| s.status = "waiting".into()),
        // 1: the user said no in the box. 2: the desktop ended it, as GNOME does with Location Services off.
        1 => {
            set(run, |s| s.status = "denied".into());
            return Ok(());
        }
        _ => {
            set(run, |s| s.status = "off".into());
            return Ok(());
        }
    }

    while let Some(signal) = positions.next().await {
        let (from, place): (OwnedObjectPath, HashMap<String, OwnedValue>) = match signal.body().deserialize() {
            Ok(b) => b,
            Err(_) => continue,
        };
        if from != path {
            continue; // another app's session
        }
        let num = |k: &str| place.get(k).and_then(|v| f64::try_from(v).ok()).filter(|v| v.is_finite());
        let (Some(lat), Some(lon), Some(accuracy)) = (num("Latitude"), num("Longitude"), num("Accuracy")) else { continue };
        if accuracy < 0.0 {
            continue;
        }
        let age = place.get("Timestamp").and_then(|v| <(u64, u64)>::try_from(v.try_clone().ok()?).ok()).map(seconds_since).unwrap_or(0.0);
        set(run, |s| {
            s.status = "located".into();
            s.fixes += 1;
            if s.fix.is_none_or(|(_, _, a, _)| accuracy <= a) {
                s.fix = Some((lat, lon, accuracy, age));
            }
        });
    }
    Ok(())
}

/// Seconds from a portal timestamp (seconds and microseconds since 1970) to now.
fn seconds_since((secs, micros): (u64, u64)) -> f64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
    (now - (secs as f64 + micros as f64 / 1e6)).max(0.0)
}
