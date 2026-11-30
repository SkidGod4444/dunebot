//! Where this PC is, from Windows' location service (Windows.Devices.Geolocation): from the Wi-Fi
//! networks nearby, a GPS where the PC has one, or a rough guess without either. Windows 11 24H2
//! and later ask the user the first time; before that, Settings › Privacy & security › Location ›
//! "Let desktop apps access your location" decides. One answer per `start`, found on a thread of its
//! own; the area's name isn't looked up (Windows has no geocoder for desktop apps that sends the
//! place nowhere new).
use crate::place::{State, lock, update};
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::time::{SystemTime, UNIX_EPOCH};
use windows::Devices::Geolocation::{GeolocationAccessStatus, Geolocator, PositionAccuracy, PositionStatus};
use windows::Foundation::TimeSpan;
use windows::Win32::Foundation::{E_ACCESSDENIED, ERROR_TIMEOUT};
use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize};
use windows::core::HRESULT;

/// Which `start` is current: an older one's thread writes nothing.
static RUN: AtomicU64 = AtomicU64::new(0);

/// Windows' TimeSpan and DateTime count 100 ns ticks.
const TICKS_PER_SEC: i64 = 10_000_000;
/// A position Windows found up to this long ago is still where the PC is.
const MAX_AGE_SECS: i64 = 60;
/// How long Windows gets to find one (the app waits 12 s in all).
const TIMEOUT_SECS: i64 = 10;
/// Seconds from 1601-01-01 (where DateTime starts) to 1970-01-01.
const EPOCH_1601: i64 = 11_644_473_600;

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
        if let Err(e) = find(run) {
            let code = e.code();
            set(run, |s| {
                if code == E_ACCESSDENIED {
                    s.status = "denied".into();
                } else if code == HRESULT::from_win32(ERROR_TIMEOUT.0) {
                    // No position in time: left "waiting", so the app says there's no fix.
                } else {
                    s.status = "error".into();
                    s.message = Some(format!("Windows' location service: {} ({:#010x})", e.message(), code.0));
                }
            });
        }
    });
}

/// Ends the current run: its thread may still finish, but writes nothing.
pub fn stop() {
    RUN.fetch_add(1, SeqCst);
}

fn find(run: u64) -> windows::core::Result<()> {
    // WinRT on this thread (the app's own threads aren't ours to change).
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    // Windows 11 24H2 and later show their own box the first time; earlier ones answer at once.
    set(run, |s| s.status = "asking".into());
    let access = Geolocator::RequestAccessAsync()?.join()?;
    if access != GeolocationAccessStatus::Allowed {
        set(run, |s| s.status = "denied".into());
        return Ok(());
    }
    set(run, |s| s.status = "waiting".into());
    let locator = Geolocator::new()?;
    locator.SetDesiredAccuracy(PositionAccuracy::High)?;
    match locator.LocationStatus()? {
        PositionStatus::Disabled => {
            set(run, |s| s.status = "off".into());
            return Ok(());
        }
        PositionStatus::NotAvailable => {
            set(run, |s| {
                s.status = "error".into();
                s.message = Some("this Windows has no location service".into());
            });
            return Ok(());
        }
        _ => {}
    }
    let found = locator
        .GetGeopositionAsyncWithAgeAndTimeout(TimeSpan { Duration: MAX_AGE_SECS * TICKS_PER_SEC }, TimeSpan { Duration: TIMEOUT_SECS * TICKS_PER_SEC })?
        .join()?;
    let coordinate = found.Coordinate()?;
    let at = coordinate.Point()?.Position()?;
    let accuracy = coordinate.Accuracy()?;
    let age = coordinate.Timestamp().map(|t| seconds_since(t.UniversalTime)).unwrap_or(0.0);
    if !(at.Latitude.is_finite() && at.Longitude.is_finite() && accuracy.is_finite() && accuracy >= 0.0) {
        return Ok(()); // nothing usable: left "waiting"
    }
    set(run, |s| {
        s.status = "located".into();
        s.fixes += 1;
        s.fix = Some((at.Latitude, at.Longitude, accuracy, age));
    });
    Ok(())
}

/// Seconds from a Windows DateTime to now (0 when it's in the future or the clock is off).
fn seconds_since(ticks_since_1601: i64) -> f64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0);
    let then = ticks_since_1601 as f64 / TICKS_PER_SEC as f64 - EPOCH_1601 as f64;
    (now - then).max(0.0)
}
