use std::{ffi::OsStr, os::windows::ffi::OsStrExt, ptr::null_mut, slice};
use windows_sys::Win32::{
    Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, HGLOBAL},
    System::{
        DataExchange::{
            CloseClipboard, GetClipboardData, GetClipboardSequenceNumber,
            IsClipboardFormatAvailable, OpenClipboard,
        },
        Memory::{GlobalLock, GlobalSize, GlobalUnlock},
        Registry::{
            RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ,
            RRF_RT_REG_SZ,
        },
    },
};

const MAX_TEXT: usize = 10_000;
const CF_UNICODETEXT: u32 = 13;
const STARTUP_FAILED: &str = "quickStartupFailed";

struct Clipboard;
impl Drop for Clipboard {
    fn drop(&mut self) {
        unsafe {
            CloseClipboard();
        }
    }
}
struct ClipboardLock(HGLOBAL);
impl Drop for ClipboardLock {
    fn drop(&mut self) {
        unsafe {
            GlobalUnlock(self.0);
        }
    }
}

fn decode_clipboard(units: &[u16]) -> Result<String, &'static str> {
    let Some(end) = units.iter().position(|&unit| unit == 0) else {
        return Err(if units.len() > MAX_TEXT {
            "quickClipboardLong"
        } else {
            "quickClipboardInvalid"
        });
    };
    let value = String::from_utf16(&units[..end]).map_err(|_| "quickClipboardInvalid")?;
    if value.trim().is_empty() {
        Err("quickClipboardEmpty")
    } else {
        Ok(value)
    }
}

pub(super) fn clipboard_sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

fn same_clipboard(expected: Option<u32>, current: u32) -> bool {
    expected.is_none_or(|value| value != 0 && value == current)
}

pub(super) fn clipboard(expected: Option<u32>) -> Result<String, &'static str> {
    unsafe {
        if OpenClipboard(null_mut()) == 0 {
            return Err("quickClipboardBusy");
        }
        let _clipboard = Clipboard;
        if !same_clipboard(expected, clipboard_sequence()) {
            return Err("quickClipboardBusy");
        }
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return Err("quickClipboardEmpty");
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            return Err("quickClipboardBusy");
        }
        let count = GlobalSize(handle) / size_of::<u16>();
        let data = GlobalLock(handle).cast::<u16>();
        if data.is_null() {
            return Err("quickClipboardBusy");
        }
        let _lock = ClipboardLock(handle);
        decode_clipboard(slice::from_raw_parts(data, count.min(MAX_TEXT + 1)))
    }
}

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(Some(0)).collect()
}

fn launch_command(path: &OsStr) -> Result<Vec<u16>, &'static str> {
    let path: Vec<u16> = path.encode_wide().collect();
    let quote = b'"' as u16;
    if path.is_empty()
        || path.iter().any(|&unit| unit == 0 || unit == quote)
        || path.len() + 2 > 260
    {
        return Err(STARTUP_FAILED);
    }
    Ok([&[quote], path.as_slice(), &[quote, 0]].concat())
}

pub(super) fn startup(enabled: Option<bool>) -> Result<bool, &'static str> {
    let key = wide(OsStr::new(r"Software\Microsoft\Windows\CurrentVersion\Run"));
    let name = wide(OsStr::new("Quick Translate"));
    unsafe {
        let result = match enabled {
            Some(true) => {
                let path = std::env::current_exe().map_err(|_| STARTUP_FAILED)?;
                let value = launch_command(path.as_os_str())?;
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    key.as_ptr(),
                    name.as_ptr(),
                    REG_SZ,
                    value.as_ptr().cast(),
                    (value.len() * size_of::<u16>()) as u32,
                )
            }
            Some(false) => RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()),
            None => {
                let mut bytes = 0;
                RegGetValueW(
                    HKEY_CURRENT_USER,
                    key.as_ptr(),
                    name.as_ptr(),
                    RRF_RT_REG_SZ,
                    null_mut(),
                    null_mut(),
                    &mut bytes,
                )
            }
        };
        match (enabled, result) {
            (Some(false) | None, ERROR_FILE_NOT_FOUND) => Ok(false),
            (value, ERROR_SUCCESS) => Ok(value.unwrap_or(true)),
            _ => Err(STARTUP_FAILED),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_tray_click_does_not_send_later_clipboard_contents() {
        assert!(same_clipboard(None, 55));
        assert!(same_clipboard(Some(55), 55));
        assert!(!same_clipboard(Some(55), 56));
        assert!(!same_clipboard(Some(0), 0));
    }
    #[test]
    fn startup_quotes_the_native_executable_path() {
        let actual =
            launch_command(OsStr::new(r"D:\002. Quick Translate\quick-translate.exe")).unwrap();
        assert_eq!(
            actual,
            wide(OsStr::new(
                r#""D:\002. Quick Translate\quick-translate.exe""#
            ))
        );
        assert!(launch_command(OsStr::new(r#"C:\bad"name.exe"#)).is_err());
    }
    #[test]
    fn clipboard_respects_utf16_limits_and_ignores_padding_after_nul() {
        assert_eq!(decode_clipboard(&[65, 0, 66]).unwrap(), "A");
        assert_eq!(decode_clipboard(&[32, 0]), Err("quickClipboardEmpty"));
        assert_eq!(decode_clipboard(&[0xd800, 0]), Err("quickClipboardInvalid"));
        assert_eq!(
            decode_clipboard(&vec![65; MAX_TEXT + 1]),
            Err("quickClipboardLong")
        );
        let mut full = vec![65; MAX_TEXT];
        full.push(0);
        assert_eq!(decode_clipboard(&full).unwrap().len(), MAX_TEXT);
    }
}
