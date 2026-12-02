//! The text the user has selected in the app they're in, for the core's `read_selection`
//! (core/src/tools/selection.rs), as one line of JSON. Never the window's title or any other text,
//! never a password field, and nothing is pressed (no ⌘C or Ctrl+C: that would overwrite the
//! clipboard).
//!
//! - macOS: Accessibility, the permission this app already holds for clicks (`ax::element_at` uses
//!   it too), so macOS asks nothing new. The front app's focused element and its `AXSelectedText`,
//!   or a web page's selected text marker range. When Dune Bot's own window is in front, the app
//!   right behind it (the user asked from Dune Bot's chats about what they selected there).
//! - Windows: UI Automation. The focused element's TextPattern selection (or a parent's). A classic
//!   Edit control that UI Automation shows without one (a WinForms text box answers through MSAA) is
//!   read with EM_GETSEL and WM_GETTEXT instead: still no keys, never a password box.
//! - Linux: AT-SPI, where the desktop's accessibility bus answers: the focused field's selection,
//!   and whether it's a password field. Otherwise the app reads the PRIMARY selection itself
//!   (electron/main.mjs).
//!
//! Fails closed: when the system can't say whether the field is a password field (its role
//! can't be read, UI Automation errs), nothing is read ("unchecked").
//!
//! `status`: "ok" (`text`, `length` or `more`, `app`), "empty" (nothing selected), "password",
//! "unchecked" (couldn't tell whether it's a password field), "unshared" (the app doesn't share its
//! selection), "own" (Dune Bot is in front), "denied" (macOS: Accessibility is off for Dune Bot),
//! "none" (Linux: AT-SPI had nothing to say), "error".

use serde_json::{Value, json};

/// What the system says about the field that has the keyboard.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Field {
    Password,
    Plain,
    /// It couldn't say: treated as a password field (nothing is read).
    Unknown,
}

impl Field {
    /// The answer for a field that isn't plain, with the app's name.
    #[allow(dead_code)]
    fn refusal(self, app: &str) -> Option<Value> {
        match self {
            Field::Plain => None,
            Field::Password => Some(json!({ "status": "password", "app": app })),
            Field::Unknown => Some(json!({ "status": "unchecked", "app": app })),
        }
    }
}

/// macOS: an element's AXRole and AXSubrole as read (or the AX error). A role must be readable;
/// a missing subrole (unsupported, no value) is normal.
#[allow(dead_code)]
pub fn mac_field(role: Result<&str, i32>, subrole: Result<&str, i32>) -> Field {
    const SECURE: &str = "AXSecureTextField";
    let role = match role {
        Ok(r) if !r.is_empty() => r,
        _ => return Field::Unknown,
    };
    let subrole = match subrole {
        Ok(s) => s,
        Err(-25205 | -25212) => "", // kAXErrorAttributeUnsupported, kAXErrorNoValue
        Err(_) => return Field::Unknown,
    };
    if role == SECURE || subrole == SECURE { Field::Password } else { Field::Plain }
}

/// Windows: UI Automation's IsPassword as read (an error: it couldn't say).
#[allow(dead_code)]
pub fn win_field(is_password: Result<bool, ()>) -> Field {
    match is_password {
        Ok(true) => Field::Password,
        Ok(false) => Field::Plain,
        Err(()) => Field::Unknown,
    }
}

/// Linux: AT-SPI's role for the focused element (None: it couldn't say). 40: password text.
#[allow(dead_code)]
pub fn atspi_field(role: Option<u32>) -> Field {
    match role {
        Some(40) => Field::Password,
        Some(_) => Field::Plain,
        None => Field::Unknown,
    }
}

/// Windows: a classic Edit control's class ("Edit", or WinForms' "WindowsForms10.EDIT.app.0…"), whose
/// selection EM_GETSEL and WM_GETTEXT can read. Not RichEdit: its offsets don't count line breaks as
/// its text does.
#[allow(dead_code)]
pub fn edit_class(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == "edit" || (n.starts_with("windowsforms") && n.split('.').any(|p| p == "edit"))
}

/// Windows: an Edit control's selected part, from its text (UTF-16) and EM_GETSEL's offsets, up to
/// `max` characters, and the part's whole length in characters. None when the offsets don't fit.
#[allow(dead_code)]
pub fn edit_part(text: &[u16], start: usize, end: usize, max: usize) -> Option<(String, usize)> {
    if start > end || end > text.len() {
        return None;
    }
    let part = String::from_utf16_lossy(&text[start..end]);
    let n = part.chars().count();
    Some((if n > max { part.chars().take(max).collect() } else { part }, n))
}

/// A name as the user knows it: one line, short.
#[allow(dead_code)]
fn tidy(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(60).collect()
}

/// The answer for `text` read in full or up to `max` characters, `total` long when known.
#[allow(dead_code)]
fn ok(text: String, total: Option<usize>, more: bool, app: &str) -> Value {
    let mut v = json!({ "status": "ok", "text": text, "app": tidy(app) });
    if let Some(n) = total {
        v["length"] = json!(n);
    }
    if more {
        v["more"] = json!(true);
    }
    v
}

#[cfg(target_os = "macos")]
pub mod mac {
    use super::{Field, Value, json, mac_field, ok, tidy};
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;
    use std::ffi::{c_char, c_void};

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXUIElementCreateApplication(pid: i32) -> *mut c_void;
        fn AXUIElementCopyAttributeValue(element: *mut c_void, attribute: *const c_void, value: *mut *const c_void) -> i32;
        fn AXUIElementCopyParameterizedAttributeValue(element: *mut c_void, attribute: *const c_void, parameter: *const c_void, value: *mut *const c_void) -> i32;
        fn AXUIElementSetMessagingTimeout(element: *mut c_void, seconds: f32) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFRelease(cf: *const c_void);
        fn CFGetTypeID(cf: *const c_void) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFStringCreateWithCString(alloc: *const c_void, s: *const c_char, encoding: u32) -> *const c_void;
        fn CFStringGetLength(s: *const c_void) -> isize;
        fn CFStringGetCharacters(s: *const c_void, range: CFRange, buf: *mut u16);
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGWindowListCopyWindowInfo(option: u32, relative_to: u32) -> *const c_void;
    }
    #[repr(C)]
    struct CFRange {
        location: isize,
        length: isize,
    }
    const UTF8: u32 = 0x0800_0100;
    // AXError.h
    const API_DISABLED: i32 = -25211;
    const NO_VALUE: i32 = -25212;

    /// A copied value (released when dropped).
    struct Owned(*const c_void);
    impl Drop for Owned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn cf(name: &std::ffi::CStr) -> Owned {
        Owned(unsafe { CFStringCreateWithCString(std::ptr::null(), name.as_ptr(), UTF8) })
    }

    /// An attribute, or the AX error code.
    fn attr(el: *const c_void, name: &std::ffi::CStr) -> Result<Owned, i32> {
        let key = cf(name);
        if key.0.is_null() {
            return Err(-1);
        }
        let mut v: *const c_void = std::ptr::null();
        match unsafe { AXUIElementCopyAttributeValue(el as *mut c_void, key.0, &mut v) } {
            0 if !v.is_null() => Ok(Owned(v)),
            0 => Err(NO_VALUE),
            e => Err(e),
        }
    }

    /// A string value: up to `max` UTF-16 units of it, and its whole length.
    fn string(v: &Owned, max: usize) -> Option<(String, usize)> {
        unsafe {
            if CFGetTypeID(v.0) != CFStringGetTypeID() {
                return None;
            }
            let len = CFStringGetLength(v.0).max(0) as usize;
            let take = len.min(max);
            let mut buf = vec![0u16; take];
            if take > 0 {
                CFStringGetCharacters(v.0, CFRange { location: 0, length: take as isize }, buf.as_mut_ptr());
            }
            Some((String::from_utf16_lossy(&buf), len))
        }
    }

    fn short(el: *const c_void, name: &std::ffi::CStr) -> Result<String, i32> {
        let v = attr(el, name)?;
        string(&v, 200).map(|(s, _)| s).ok_or(-1)
    }

    /// Whether `el` is a password field, as its role and subrole say (fails closed).
    fn field(el: *const c_void) -> Field {
        let (role, subrole) = (short(el, c"AXRole"), short(el, c"AXSubrole"));
        mac_field(role.as_deref().map_err(|e| *e), subrole.as_deref().map_err(|e| *e))
    }

    unsafe fn get(dict: *mut AnyObject, key: &str) -> *mut AnyObject {
        unsafe { msg_send![dict, objectForKey: &*NSString::from_str(key)] }
    }
    unsafe fn num(obj: *mut AnyObject) -> Option<f64> {
        if obj.is_null() { None } else { Some(unsafe { msg_send![obj, doubleValue] }) }
    }

    /// The app in front, as a process id (-1: none).
    fn front_pid() -> i64 {
        unsafe {
            let Some(cls) = AnyClass::get(c"NSWorkspace") else { return -1 };
            let ws: *mut AnyObject = msg_send![cls, sharedWorkspace];
            if ws.is_null() {
                return -1;
            }
            let app: *mut AnyObject = msg_send![ws, frontmostApplication];
            if app.is_null() {
                return -1;
            }
            let pid: i32 = msg_send![app, processIdentifier];
            pid as i64
        }
    }

    /// The app of the frontmost ordinary window that isn't `own`'s (-1: none): the app the user was
    /// in before Dune Bot's window.
    fn app_behind(own: i64) -> i64 {
        unsafe {
            // On-screen windows only, without the desktop's, front to back.
            let list = CGWindowListCopyWindowInfo(1 | 16, 0) as *mut AnyObject;
            if list.is_null() {
                return -1;
            }
            let mut found = -1;
            let count: usize = msg_send![list, count];
            for i in 0..count {
                let w: *mut AnyObject = msg_send![list, objectAtIndex: i];
                if num(get(w, "kCGWindowLayer")) != Some(0.0) || num(get(w, "kCGWindowAlpha")).unwrap_or(1.0) <= 0.0 {
                    continue;
                }
                let pid = num(get(w, "kCGWindowOwnerPID")).map(|p| p as i64).unwrap_or(-1);
                if pid > 0 && pid != own {
                    found = pid;
                    break;
                }
            }
            CFRelease(list as *const c_void);
            found
        }
    }

    fn app_name(pid: i64, el: *const c_void) -> String {
        let t = short(el, c"AXTitle").unwrap_or_default();
        if !t.trim().is_empty() {
            return tidy(&t);
        }
        unsafe {
            let Some(cls) = AnyClass::get(c"NSRunningApplication") else { return String::new() };
            let app: *mut AnyObject = msg_send![cls, runningApplicationWithProcessIdentifier: pid as i32];
            if app.is_null() {
                return String::new();
            }
            let name: *mut NSString = msg_send![app, localizedName];
            if name.is_null() { String::new() } else { tidy(&(*name).to_string()) }
        }
    }

    pub fn selected(max: usize) -> Value {
        if !unsafe { AXIsProcessTrusted() } {
            return json!({ "status": "denied" });
        }
        let own = std::process::id() as i64;
        let mut pid = front_pid();
        if pid == own || pid <= 0 {
            pid = app_behind(own);
        }
        if pid <= 0 {
            return json!({ "status": "own" });
        }
        let app = Owned(unsafe { AXUIElementCreateApplication(pid as i32) } as *const c_void);
        if app.0.is_null() {
            return json!({ "status": "unshared" });
        }
        unsafe { AXUIElementSetMessagingTimeout(app.0 as *mut c_void, 1.0) };
        let name = app_name(pid, app.0);
        let focused = match attr(app.0, c"AXFocusedUIElement") {
            Ok(f) => f,
            Err(API_DISABLED) => return json!({ "status": "denied" }),
            // Nothing has the keyboard in it.
            Err(NO_VALUE) => return json!({ "status": "empty", "app": name }),
            Err(_) => return json!({ "status": "unshared", "app": name }),
        };
        if let Some(no) = field(focused.0).refusal(&name) {
            return no;
        }
        // The focused element, then up to four of its parents (a link inside the page the text is
        // selected in): the first that holds selected text.
        let mut chain = vec![focused];
        for _ in 0..4 {
            match attr(chain[chain.len() - 1].0, c"AXParent") {
                Ok(p) => chain.push(p),
                Err(_) => break,
            }
        }
        let mut shares = false;
        for el in &chain {
            if let Some(no) = field(el.0).refusal(&name) {
                return no;
            }
            if let Ok(v) = attr(el.0, c"AXSelectedText") {
                shares = true;
                if let Some((text, len)) = string(&v, max)
                    && !text.trim().is_empty()
                {
                    return ok(text, Some(len), false, &name);
                }
            }
        }
        // Web pages (Safari, Chrome): the selection as a text marker range.
        for el in &chain {
            let Ok(range) = attr(el.0, c"AXSelectedTextMarkerRange") else { continue };
            shares = true;
            let key = cf(c"AXStringForTextMarkerRange");
            let mut v: *const c_void = std::ptr::null();
            if unsafe { AXUIElementCopyParameterizedAttributeValue(el.0 as *mut c_void, key.0, range.0, &mut v) } == 0 && !v.is_null() {
                let v = Owned(v);
                if let Some((text, len)) = string(&v, max)
                    && !text.trim().is_empty()
                {
                    return ok(text, Some(len), false, &name);
                }
            }
        }
        json!({ "status": if shares { "empty" } else { "unshared" }, "app": name })
    }
}

#[cfg(target_os = "windows")]
pub mod win {
    use super::{Value, edit_class, edit_part, json, ok, tidy, win_field};
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW};
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTextPattern, UIA_TextPatternId};
    use windows::core::PWSTR;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> HWND;
        fn GetWindowThreadProcessId(w: HWND, pid: *mut u32) -> u32;
        fn GetGUIThreadInfo(thread: u32, info: *mut GuiThreadInfo) -> i32;
        fn GetClassNameW(w: HWND, buf: *mut u16, max: i32) -> i32;
        #[cfg(target_pointer_width = "64")]
        fn GetWindowLongPtrW(w: HWND, index: i32) -> isize;
        #[cfg(target_pointer_width = "32")]
        #[link_name = "GetWindowLongW"]
        fn GetWindowLongPtrW(w: HWND, index: i32) -> isize;
        fn SendMessageTimeoutW(w: HWND, msg: u32, wparam: usize, lparam: isize, flags: u32, timeout: u32, result: *mut usize) -> isize;
    }

    #[repr(C)]
    struct GuiThreadInfo {
        size: u32,
        flags: u32,
        active: HWND,
        focus: HWND,
        capture: HWND,
        menu_owner: HWND,
        move_size: HWND,
        caret: HWND,
        caret_rect: [i32; 4],
    }
    const GWL_STYLE: i32 = -16;
    const ES_PASSWORD: isize = 0x20;
    const EM_GETSEL: u32 = 0x00B0;
    const WM_GETTEXT: u32 = 0x000D;
    const WM_GETTEXTLENGTH: u32 = 0x000E;
    const SMTO_BLOCK_ABORTIFHUNG: u32 = 0x0001 | 0x0002;

    /// The classic Edit control with the keyboard in `pid`'s window, read without UI Automation:
    /// EM_GETSEL's offsets and WM_GETTEXT (both marshalled by Windows between processes; only the
    /// selected part leaves this function). None when the focus isn't such a control.
    unsafe fn edit_control(pid: i32, name: &str, max: usize) -> Option<Value> {
        unsafe {
            let thread = GetWindowThreadProcessId(GetForegroundWindow(), std::ptr::null_mut());
            let mut info: GuiThreadInfo = std::mem::zeroed();
            info.size = std::mem::size_of::<GuiThreadInfo>() as u32;
            if thread == 0 || GetGUIThreadInfo(thread, &mut info) == 0 || info.focus.0.is_null() {
                return None;
            }
            let w = info.focus;
            let mut owner = 0u32;
            GetWindowThreadProcessId(w, &mut owner);
            if owner as i32 != pid {
                return None;
            }
            let mut class = [0u16; 256];
            let n = GetClassNameW(w, class.as_mut_ptr(), class.len() as i32);
            if n <= 0 || !edit_class(&String::from_utf16_lossy(&class[..n as usize])) {
                return None;
            }
            // A password box is never read; a style that can't be read counts as one (fails closed).
            let style = GetWindowLongPtrW(w, GWL_STYLE);
            if style == 0 {
                return Some(json!({ "status": "unchecked", "app": name }));
            }
            if style & ES_PASSWORD != 0 {
                return Some(json!({ "status": "password", "app": name }));
            }
            let send = |msg: u32, wparam: usize, lparam: isize| -> Option<usize> {
                let mut r = 0usize;
                (SendMessageTimeoutW(w, msg, wparam, lparam, SMTO_BLOCK_ABORTIFHUNG, 1000, &mut r) != 0).then_some(r)
            };
            // Offsets in 16 bits each; past 65,535 characters it says -1 (then: not shared).
            let sel = send(EM_GETSEL, 0, 0)?;
            if sel as isize == -1 {
                return None;
            }
            let (start, end) = (sel & 0xFFFF, (sel >> 16) & 0xFFFF);
            if start == end {
                return Some(json!({ "status": "empty", "app": name }));
            }
            let len = send(WM_GETTEXTLENGTH, 0, 0)?;
            if len > 1 << 20 {
                return None;
            }
            let mut buf = vec![0u16; len + 1];
            let got = send(WM_GETTEXT, buf.len(), buf.as_mut_ptr() as isize)?;
            let (text, total) = edit_part(&buf[..got.min(len)], start, end, max)?;
            if text.trim().is_empty() {
                return Some(json!({ "status": "empty", "app": name }));
            }
            Some(ok(text, Some(total), false, name))
        }
    }

    /// The program's file name without ".exe" ("WINWORD", "chrome"): never a window's title.
    fn app_name(pid: i32) -> String {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid as u32) else { return String::new() };
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let got = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
            let _ = CloseHandle(h);
            if got.is_err() {
                return String::new();
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let file = path.rsplit(['\\', '/']).next().unwrap_or("");
            tidy(file.strip_suffix(".exe").or_else(|| file.strip_suffix(".EXE")).unwrap_or(file))
        }
    }

    fn read(max: usize) -> windows::core::Result<Value> {
        let own = std::process::id();
        unsafe {
            let mut fg = 0u32;
            GetWindowThreadProcessId(GetForegroundWindow(), &mut fg);
            if fg == own {
                return Ok(json!({ "status": "own" }));
            }
            let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let focused = uia.GetFocusedElement()?;
            let pid = focused.CurrentProcessId().unwrap_or(0);
            if pid as u32 == own {
                return Ok(json!({ "status": "own" }));
            }
            let name = app_name(pid);
            let field = |el: &IUIAutomationElement| win_field(el.CurrentIsPassword().map(|b| b.as_bool()).map_err(|_| ()));
            if let Some(no) = field(&focused).refusal(&name) {
                return Ok(no);
            }
            // The focused element, then up to four parents (a document around a focused link).
            let walker = uia.ControlViewWalker()?;
            let mut el: IUIAutomationElement = focused;
            let mut shares = false;
            for _ in 0..5 {
                if let Some(no) = field(&el).refusal(&name) {
                    return Ok(no);
                }
                if let Ok(pattern) = el.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
                    shares = true;
                    let ranges = pattern.GetSelection()?;
                    let mut text = String::new();
                    let mut more = false;
                    for i in 0..ranges.Length().unwrap_or(0) {
                        let left = max.saturating_sub(text.chars().count());
                        if left == 0 {
                            more = true;
                            break;
                        }
                        let part = ranges.GetElement(i)?.GetText((left + 1) as i32)?.to_string();
                        if !text.is_empty() && !part.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(&part);
                    }
                    let n = text.chars().count();
                    if n > max {
                        more = true;
                        text = text.chars().take(max).collect();
                    }
                    if !text.trim().is_empty() {
                        return Ok(ok(text, (!more).then_some(n), more, &name));
                    }
                    break;
                }
                match walker.GetParentElement(&el) {
                    Ok(p) => el = p,
                    Err(_) => break,
                }
            }
            if !shares && let Some(v) = edit_control(pid, &name, max) {
                return Ok(v);
            }
            Ok(json!({ "status": if shares { "empty" } else { "unshared" }, "app": name }))
        }
    }

    pub fn selected(max: usize) -> Value {
        // On the add-on's worker thread: COM for this call only.
        let init = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        let r = read(max).unwrap_or_else(|e| json!({ "status": "error", "error": format!("UI Automation: {}", e.message()) }));
        if init.is_ok() {
            unsafe { CoUninitialize() };
        }
        r
    }
}

#[cfg(target_os = "linux")]
pub mod linux {
    //! AT-SPI over D-Bus: the desktop's accessibility bus (org.a11y.Bus), the registry's apps, the
    //! active window, and the focused element in it. GTK and Qt apps are there when the desktop's
    //! accessibility is on (GNOME's is, by default, for GTK); Chromium and Electron apps only while a
    //! screen reader runs. Time-boxed: what doesn't answer quickly counts as nothing.
    use super::{Value, atspi_field, json, ok, tidy};
    use std::collections::HashMap;
    use std::time::Duration;
    use zbus::zvariant::{OwnedObjectPath, OwnedValue};
    use zbus::{Connection, connection};

    const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";
    const STATE_ACTIVE: u32 = 1;
    const STATE_FOCUSED: u32 = 12;
    /// How many elements a search of the window may look at (when the app can't search itself).
    const BUDGET: usize = 600;

    type Ref = (String, OwnedObjectPath);

    async fn call<B, R>(c: &Connection, at: &Ref, iface: &str, method: &str, body: &B) -> zbus::Result<R>
    where
        B: serde::ser::Serialize + zbus::zvariant::DynamicType,
        R: for<'d> zbus::zvariant::DynamicDeserialize<'d>,
    {
        c.call_method(Some(at.0.as_str()), at.1.as_str(), Some(iface), method, body).await?.body().deserialize()
    }

    async fn children(c: &Connection, at: &Ref) -> Vec<Ref> {
        call::<_, Vec<(String, OwnedObjectPath)>>(c, at, ACCESSIBLE, "GetChildren", &()).await.unwrap_or_default()
    }

    async fn has_state(c: &Connection, at: &Ref, state: u32) -> bool {
        let s: Vec<u32> = call(c, at, ACCESSIBLE, "GetState", &()).await.unwrap_or_default();
        s.get((state / 32) as usize).is_some_and(|w| w & (1 << (state % 32)) != 0)
    }

    /// The focused element in `window`: the app's own search (Collection), else a bounded walk.
    async fn focused_in(c: &Connection, window: &Ref) -> Option<Ref> {
        // A match rule: the FOCUSED state, any attributes, roles and interfaces (ALL of none).
        let states = vec![(1i32 << STATE_FOCUSED), 0];
        let rule = (states, 1i32, HashMap::<String, String>::new(), 1i32, vec![0i32; 4], 1i32, Vec::<String>::new(), 1i32, false);
        let found: zbus::Result<Vec<(String, OwnedObjectPath)>> = call(c, window, "org.a11y.atspi.Collection", "GetMatches", &(rule, 1u32, 1i32, true)).await;
        if let Ok(Some(f)) = found.map(|v| v.into_iter().next()) {
            return Some(f);
        }
        let mut todo = vec![window.clone()];
        let mut seen = 0;
        while let Some(at) = todo.pop() {
            seen += 1;
            if seen > BUDGET {
                return None;
            }
            if has_state(c, &at, STATE_FOCUSED).await {
                return Some(at);
            }
            todo.extend(children(c, &at).await.into_iter().rev());
        }
        None
    }

    async fn find(max: usize) -> zbus::Result<Value> {
        let session = Connection::session().await?;
        let bus: Ref = ("org.a11y.Bus".into(), OwnedObjectPath::try_from("/org/a11y/bus")?);
        let address: String = call(&session, &bus, "org.a11y.Bus", "GetAddress", &()).await?;
        let c = connection::Builder::address(address.as_str())?.build().await?;
        let root: Ref = ("org.a11y.atspi.Registry".into(), OwnedObjectPath::try_from("/org/a11y/atspi/accessible/root")?);
        let dbus: Ref = ("org.freedesktop.DBus".into(), OwnedObjectPath::try_from("/org/freedesktop/DBus")?);
        let own = std::process::id();
        for app in children(&c, &root).await {
            let pid: u32 = call(&c, &dbus, "org.freedesktop.DBus", "GetConnectionUnixProcessID", &(app.0.as_str(),)).await.unwrap_or(0);
            if pid == own {
                continue;
            }
            for window in children(&c, &app).await {
                if !has_state(&c, &window, STATE_ACTIVE).await {
                    continue;
                }
                let name: String = call::<_, OwnedValue>(&c, &app, "org.freedesktop.DBus.Properties", "Get", &(ACCESSIBLE, "Name"))
                    .await
                    .ok()
                    .and_then(|v| String::try_from(v).ok())
                    .unwrap_or_default();
                let name = tidy(&name);
                let Some(f) = focused_in(&c, &window).await else { return Ok(json!({ "status": "none", "app": name })) };
                let role: Option<u32> = call(&c, &f, ACCESSIBLE, "GetRole", &()).await.ok();
                if let Some(no) = atspi_field(role).refusal(&name) {
                    return Ok(no);
                }
                let n: i32 = call(&c, &f, "org.a11y.atspi.Text", "GetNSelections", &()).await.unwrap_or(0);
                if n < 1 {
                    return Ok(json!({ "status": "none", "app": name }));
                }
                let (start, end): (i32, i32) = call(&c, &f, "org.a11y.atspi.Text", "GetSelection", &(0i32,)).await?;
                let total = (end - start).max(0) as usize;
                let stop = start + total.min(max) as i32;
                let text: String = call(&c, &f, "org.a11y.atspi.Text", "GetText", &(start, stop)).await?;
                if text.trim().is_empty() {
                    return Ok(json!({ "status": "none", "app": name }));
                }
                return Ok(ok(text, Some(total), false, &name));
            }
        }
        Ok(json!({ "status": "none" }))
    }

    pub fn selected(max: usize) -> Value {
        let timeout = async {
            async_io::Timer::after(Duration::from_millis(1500)).await;
            Ok(json!({ "status": "none" }))
        };
        async_io::block_on(futures_lite::future::or(find(max), timeout)).unwrap_or_else(|_| json!({ "status": "none" }))
    }
}

/// This system's answer, as JSON text.
pub fn selected(max: usize) -> String {
    #[cfg(target_os = "macos")]
    let v = mac::selected(max);
    #[cfg(target_os = "windows")]
    let v = win::selected(max);
    #[cfg(target_os = "linux")]
    let v = linux::selected(max);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let v = {
        let _ = max;
        json!({ "status": "unsupported" })
    };
    v.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_one_short_line() {
        assert_eq!(tidy("  Microsoft\n Word  "), "Microsoft Word");
        assert_eq!(tidy(&"x".repeat(100)).len(), 60);
    }

    #[test]
    fn a_field_nobody_can_vouch_for_is_never_read() {
        // macOS: a readable role and no subrole is plain; a secure role or subrole is a password.
        assert_eq!(mac_field(Ok("AXTextArea"), Err(-25205)), Field::Plain);
        assert_eq!(mac_field(Ok("AXTextField"), Ok("AXSearchField")), Field::Plain);
        assert_eq!(mac_field(Ok("AXSecureTextField"), Err(-25212)), Field::Password);
        assert_eq!(mac_field(Ok("AXTextField"), Ok("AXSecureTextField")), Field::Password);
        // The role can't be read (the app didn't answer, an error), or the subrole errs another way: unknown.
        assert_eq!(mac_field(Err(-25204), Ok("")), Field::Unknown);
        assert_eq!(mac_field(Ok(""), Err(-25205)), Field::Unknown);
        assert_eq!(mac_field(Ok("AXTextField"), Err(-25204)), Field::Unknown);
        // Windows: IsPassword errs: unknown.
        assert_eq!(win_field(Ok(false)), Field::Plain);
        assert_eq!(win_field(Ok(true)), Field::Password);
        assert_eq!(win_field(Err(())), Field::Unknown);
        // Linux: AT-SPI's role 40 is password text; no role: unknown.
        assert_eq!(atspi_field(Some(61)), Field::Plain);
        assert_eq!(atspi_field(Some(40)), Field::Password);
        assert_eq!(atspi_field(None), Field::Unknown);
        // And each refuses without a text.
        assert_eq!(Field::Unknown.refusal("Notes"), Some(json!({ "status": "unchecked", "app": "Notes" })));
        assert_eq!(Field::Password.refusal("Notes"), Some(json!({ "status": "password", "app": "Notes" })));
        assert_eq!(Field::Plain.refusal("Notes"), None);
    }

    #[test]
    fn a_classic_edit_controls_selection() {
        assert!(edit_class("Edit") && edit_class("EDIT") && edit_class("WindowsForms10.EDIT.app.0.141b42a_r6_ad1"));
        assert!(!edit_class("RichEdit20W") && !edit_class("WindowsForms10.RichEdit20W.app.0.1") && !edit_class("RICHEDIT50W") && !edit_class("Chrome_RenderWidgetHostHWND") && !edit_class("EditorPane"));
        let text: Vec<u16> = "Made-up: the quick brown fox\r\nnext line é".encode_utf16().collect();
        let at = |s: &str| "Made-up: the quick brown fox\r\nnext line é".find(s).unwrap();
        assert_eq!(edit_part(&text, at("brown"), at("brown") + 9, 100), Some(("brown fox".into(), 9)));
        // Across a line break, as the control counts it (\r\n is two).
        assert_eq!(edit_part(&text, at("fox"), at("next") + 4, 100), Some(("fox\r\nnext".into(), 9)));
        // Cut at `max` characters, with the whole length.
        assert_eq!(edit_part(&text, 0, 7, 4), Some(("Made".into(), 7)));
        // Offsets that don't fit the text: nothing.
        assert_eq!(edit_part(&text, 5, 2, 100), None);
        assert_eq!(edit_part(&text, 0, text.len() + 1, 100), None);
    }

    #[test]
    fn an_answer_says_how_long() {
        let v = ok("hi".into(), Some(5), false, "Notes");
        assert_eq!(v, json!({ "status": "ok", "text": "hi", "app": "Notes", "length": 5 }));
        let v = ok("hi".into(), None, true, "");
        assert_eq!(v["more"], json!(true));
        assert!(v.get("length").is_none());
    }
}
