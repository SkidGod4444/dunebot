//! macOS: which key types a character on the keyboard layout in use, for press_keys' shortcuts.
//! A key code is a place on the keyboard, not a letter: the US layout's place for A (code 0) is Q on
//! a French (AZERTY) keyboard, so "⌘A" sent as code 0 was ⌘Q there and quit the app in front; ⌘Z
//! was ⌘W. Shortcuts use the layout macOS itself uses for them: the user's own when it types Latin
//! letters (AZERTY, QWERTZ, Dvorak), else the Latin one beside it (with a Russian or Hindi layout).
//! Asked with ⌘ held when the shortcut has it: a layout can give other characters then (AZERTY's
//! number row gives digits with ⌘).

use std::ffi::c_void;
use std::sync::Mutex;

type CFTypeRef = *const c_void;

/// The Text Input Sources calls aren't safe from two threads at once: two at the same moment abort
/// the process (seen in the tests, which run side by side). The app asks from one thread, but every
/// use holds this.
static TIS: Mutex<()> = Mutex::new(());

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn TISCopyCurrentASCIICapableKeyboardLayoutInputSource() -> CFTypeRef;
    fn TISGetInputSourceProperty(source: CFTypeRef, key: CFTypeRef) -> CFTypeRef;
    #[allow(dead_code)]
    fn TISCreateInputSourceList(properties: CFTypeRef, include_all_installed: u8) -> CFTypeRef;
    fn LMGetKbdType() -> u8;
    static kTISPropertyUnicodeKeyLayoutData: CFTypeRef;
    #[allow(dead_code)]
    static kTISPropertyInputSourceID: CFTypeRef;
    #[allow(clippy::too_many_arguments)]
    fn UCKeyTranslate(
        layout: *const c_void,
        virtual_key_code: u16,
        key_action: u16,
        modifier_key_state: u32,
        keyboard_type: u32,
        key_translate_options: u32,
        dead_key_state: *mut u32,
        max_string_length: usize,
        actual_string_length: *mut usize,
        unicode_string: *mut u16,
    ) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(cf: CFTypeRef);
    fn CFDataGetBytePtr(data: CFTypeRef) -> *const u8;
}

const KEY_ACTION_DOWN: u16 = 0;
const NO_DEAD_KEYS: u32 = 1;
/// UCKeyTranslate's modifier state is the Carbon modifiers shifted right by 8: cmdKey (1 << 8) is 1.
const CMD_STATE: u32 = 1;
/// The main block's keys (letters, digits, punctuation): the keypad (65 and up) types digits too,
/// but a shortcut means the main row.
const MAIN_KEYS: std::ops::RangeInclusive<u16> = 0..=50;

/// What `code` types on `layout` (UCKeyboardLayout data), with ⌘ held or not.
fn typed(layout: *const c_void, code: u16, cmd: bool) -> Option<String> {
    let mut dead = 0u32;
    let mut buf = [0u16; 4];
    let mut len = 0usize;
    let r = unsafe {
        UCKeyTranslate(
            layout,
            code,
            KEY_ACTION_DOWN,
            if cmd { CMD_STATE } else { 0 },
            LMGetKbdType() as u32,
            NO_DEAD_KEYS,
            &mut dead,
            buf.len(),
            &mut len,
            buf.as_mut_ptr(),
        )
    };
    (r == 0 && len > 0).then(|| String::from_utf16_lossy(&buf[..len]))
}

/// The key that types `ch` on `layout`, the main block first. None: no key does on its own.
fn code_in(layout: *const c_void, ch: char, cmd: bool) -> Option<u16> {
    let want = ch.to_string();
    MAIN_KEYS.clone().find(|&code| typed(layout, code, cmd).as_deref() == Some(&want))
}

/// The layout data of an input source (borrowed from it: valid while the source is held).
fn layout_of(source: CFTypeRef) -> Option<*const c_void> {
    if source.is_null() {
        return None;
    }
    let data = unsafe { TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) };
    if data.is_null() {
        return None;
    }
    let p = unsafe { CFDataGetBytePtr(data) };
    (!p.is_null()).then_some(p as *const c_void)
}

/// The key code that types `ch` (one character) in a shortcut on this Mac's layout now, or None
/// (the caller keeps the US place).
pub fn code_for(ch: char, cmd: bool) -> Option<u16> {
    let _one = TIS.lock().unwrap_or_else(|e| e.into_inner());
    let source = unsafe { TISCopyCurrentASCIICapableKeyboardLayoutInputSource() };
    let code = layout_of(source).and_then(|l| code_in(l, ch, cmd));
    if !source.is_null() {
        unsafe { CFRelease(source) };
    }
    code
}

/// `f` with a layout installed on this Mac, by its id ("com.apple.keylayout.French"), whichever the
/// user has picked (nothing about the user's own keyboard changes). Tests only.
#[cfg(test)]
fn with_layout<T>(id: &str, f: impl FnOnce(*const c_void) -> T) -> Option<T> {
    use core_foundation_shim::*;
    let _one = TIS.lock().unwrap_or_else(|e| e.into_inner());
    let key = unsafe { kTISPropertyInputSourceID };
    let value = cfstr(id);
    let filter = dict(key, value);
    let list = unsafe { TISCreateInputSourceList(filter, 1) };
    let out = if list.is_null() || array_len(list) == 0 { None } else { layout_of(array_at(list, 0)).map(f) };
    unsafe {
        if !list.is_null() {
            CFRelease(list);
        }
        CFRelease(filter);
        CFRelease(value);
    }
    out
}

#[cfg(test)]
mod core_foundation_shim {
    use super::CFTypeRef;
    use std::ffi::{c_void, CString};

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCString(alloc: CFTypeRef, s: *const i8, encoding: u32) -> CFTypeRef;
        fn CFDictionaryCreate(alloc: CFTypeRef, keys: *const CFTypeRef, values: *const CFTypeRef, n: isize, kcb: *const c_void, vcb: *const c_void) -> CFTypeRef;
        fn CFArrayGetCount(a: CFTypeRef) -> isize;
        fn CFArrayGetValueAtIndex(a: CFTypeRef, i: isize) -> CFTypeRef;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
    }

    pub fn cfstr(s: &str) -> CFTypeRef {
        let c = CString::new(s).unwrap();
        unsafe { CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), 0x0800_0100) }
    }
    pub fn dict(k: CFTypeRef, v: CFTypeRef) -> CFTypeRef {
        unsafe { CFDictionaryCreate(std::ptr::null(), &k, &v, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks) }
    }
    pub fn array_len(a: CFTypeRef) -> isize {
        unsafe { CFArrayGetCount(a) }
    }
    pub fn array_at(a: CFTypeRef, i: isize) -> CFTypeRef {
        unsafe { CFArrayGetValueAtIndex(a, i) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shortcuts_letter_is_found_on_the_layout_in_use() {
        // US: the places press_keys always sent.
        let us = with_layout("com.apple.keylayout.US", |l| (code_in(l, 'a', true), code_in(l, 'q', true), code_in(l, 'z', true))).expect("the US layout");
        assert_eq!(us, (Some(0), Some(12), Some(6)));
        // French (AZERTY): A is where the US has Q, and the US A is Q. "⌘A" sent as code 0 was ⌘Q.
        let fr = with_layout("com.apple.keylayout.French", |l| (code_in(l, 'a', true), code_in(l, 'q', true), code_in(l, 'z', true), code_in(l, 'w', true), typed(l, 0, true))).expect("the French layout");
        assert_eq!((fr.0, fr.1, fr.2, fr.3), (Some(12), Some(0), Some(13), Some(6)), "{fr:?}");
        assert_eq!(fr.4.as_deref(), Some("q"), "code 0 with ⌘ on AZERTY");
        // German (QWERTZ): Z and Y swap.
        let de = with_layout("com.apple.keylayout.German", |l| (code_in(l, 'z', true), code_in(l, 'y', true))).expect("the German layout");
        assert_eq!(de, (Some(16), Some(6)));
        // A character no key types alone: none (the caller keeps the US place).
        assert_eq!(with_layout("com.apple.keylayout.US", |l| code_in(l, 'é', true)).unwrap(), None);
    }

    #[test]
    fn the_current_layout_answers() {
        // Whatever this Mac uses, a Latin layout types "a" somewhere on the main block.
        assert!(code_for('a', true).is_some_and(|c| c <= 50));
    }
}
