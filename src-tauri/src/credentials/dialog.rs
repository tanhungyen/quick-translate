use super::{windows::wide, KeyError, Locale, Prompt, Secret, MAX_LENGTH};
use std::cell::Cell;
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        Controls::{EM_EMPTYUNDOBUFFER, EM_GETPASSWORDCHAR, EM_SETLIMITTEXT, EM_SETSEL},
        WindowsAndMessaging::{
            DialogBoxParamW, EndDialog, GetDlgItem, GetDlgItemTextW, GetWindowLongPtrW, IsWindow,
            SendDlgItemMessageW, SendMessageW, SetDlgItemTextW, SetWindowLongPtrW, SetWindowTextW,
            GWLP_USERDATA, IDCANCEL, IDOK, WM_CLOSE, WM_COMMAND, WM_INITDIALOG, WM_NEXTDLGCTL,
        },
    },
};
use zeroize::Zeroizing;

// IDs in credential.rc. The delete dialog has no edit control and defaults to Cancel.
const CHAT: usize = 203;
const ENTER: usize = 201;
const DELETE: usize = 202;
const HINT: i32 = 101;
const LABEL: i32 = 102;
const EDIT: i32 = 103;
const ERROR: i32 = 104;

pub(super) struct NativePrompt {
    pub(super) owner: HWND,
    pub(super) locale: Locale,
}

struct Dialog {
    template: usize,
    title: String,
    hint: String,
    label: String,
    invalid: String,
    submit: String,
    cancel: String,
    result: Cell<Option<Secret>>,
}

impl Dialog {
    fn new(locale: Locale, template: usize, previous: Option<&str>) -> Result<Self, KeyError> {
        // Only the locale comes from IPC. The WebView cannot supply dialog copy or button labels.
        let resources: serde_json::Value =
            serde_json::from_str(include_str!("../../../src/credentials.json"))
                .map_err(|_| KeyError::DialogFailed)?;
        let strings = &resources[match locale {
            Locale::Vi => "vi",
            Locale::En => "en",
        }];
        let get = |key: &str| {
            strings
                .get(key)
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .ok_or(KeyError::DialogFailed)
        };
        let (title, hint, submit) = match (template, previous) {
            (ENTER, None) => ("dialogAdd", "dialogStore", "dialogSave"),
            (ENTER, Some(_)) => ("dialogReplace", "dialogReplaceHint", "keyReplace"),
            (DELETE, Some(_)) => ("dialogDelete", "dialogDeleteHint", "keyDelete"),
            _ => return Err(KeyError::DialogFailed),
        };
        Ok(Self {
            template,
            title: format!("Quick Translate · {}", get(title)?),
            hint: get(hint)?.replace("{{masked}}", previous.unwrap_or_default()),
            label: get("dialogField")?,
            invalid: get("dialogInvalid")?,
            submit: get(submit)?,
            cancel: get("dialogCancel")?,
            result: Cell::new(None),
        })
    }

    fn show(&self, owner: HWND) -> Result<bool, KeyError> {
        // SAFETY: the system dialog is synchronous and runs on this thread. The state
        // remains alive for its entire message loop and is never sent to the WebView.
        let result = unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            if instance.is_null() || IsWindow(owner) == 0 {
                return Err(KeyError::DialogFailed);
            }
            DialogBoxParamW(
                instance,
                self.template as *const u16,
                owner,
                Some(dialog_proc),
                std::ptr::from_ref(self) as LPARAM,
            )
        };
        match result {
            1 => Ok(true),
            2 => Ok(false),
            _ => Err(KeyError::DialogFailed),
        }
    }
}

pub(super) fn chat(owner: HWND, locale: Locale, base: &str) -> Result<Option<Secret>, KeyError> {
    let mut d = Dialog::new(locale, ENTER, None)?;
    d.template = CHAT;
    d.title = "Quick Translate · Chat Completions".into();
    d.hint = base.to_owned();
    d.label = if locale == Locale::Vi {
        "Khóa API cho địa chỉ trên"
    } else {
        "API key for the address above"
    }
    .into();
    d.invalid = if locale == Locale::Vi {
        "Dùng 1–1024 ký tự ASCII, không có khoảng trắng."
    } else {
        "Use 1–1024 printable ASCII characters without spaces."
    }
    .into();
    if d.show(owner)? {
        Ok(d.result.take())
    } else {
        Ok(None)
    }
}
impl Prompt for NativePrompt {
    fn enter(&self, previous: Option<&str>) -> Result<Option<Secret>, KeyError> {
        let dialog = Dialog::new(self.locale, ENTER, previous)?;
        if dialog.show(self.owner)? {
            Ok(Some(dialog.result.take().ok_or(KeyError::DialogFailed)?))
        } else {
            Ok(None)
        }
    }

    fn confirm_delete(&self, masked: &str) -> Result<bool, KeyError> {
        Dialog::new(self.locale, DELETE, Some(masked))?.show(self.owner)
    }
}

fn parse_input(input: &[u16]) -> Option<Secret> {
    if input.len() > MAX_LENGTH || input.iter().any(|&ch| ch > 127) {
        return None;
    }
    let mut bytes = Zeroizing::new([0u8; MAX_LENGTH]);
    for (out, &ch) in bytes.iter_mut().zip(input) {
        *out = ch as u8;
    }
    Secret::parse(&bytes[..input.len()])
}

// SAFETY: these functions run only as part of our dialog procedure. All text pointers
// are terminated and remain valid until each synchronous Win32 call returns.
unsafe fn initialize(hwnd: HWND, dialog: &Dialog) -> bool {
    let set = |id, value: &str| SetDlgItemTextW(hwnd, id, wide(value).as_ptr()) != 0;
    if SetWindowTextW(hwnd, wide(&dialog.title).as_ptr()) == 0
        || !set(HINT, &dialog.hint)
        || !set(IDOK, &dialog.submit)
        || !set(IDCANCEL, &dialog.cancel)
    {
        return false;
    }
    if matches!(dialog.template, ENTER | CHAT) {
        if !set(LABEL, &dialog.label)
            || SendDlgItemMessageW(hwnd, EDIT, EM_GETPASSWORDCHAR, 0, 0) == 0
        {
            return false;
        }
        // One sentinel beyond the valid range prevents silently accepting a truncated paste.
        SendDlgItemMessageW(
            hwnd,
            EDIT,
            EM_SETLIMITTEXT,
            if dialog.template == CHAT {
                1025
            } else {
                MAX_LENGTH + 1
            },
            0,
        );
    }
    true
}

unsafe fn finish(hwnd: HWND, result: i32) {
    if !GetDlgItem(hwnd, EDIT).is_null() {
        SetDlgItemTextW(hwnd, EDIT, [0u16].as_ptr());
        SendDlgItemMessageW(hwnd, EDIT, EM_EMPTYUNDOBUFFER, 0, 0);
    }
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
    EndDialog(hwnd, result as isize);
}

unsafe extern "system" fn dialog_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> isize {
    match msg {
        WM_INITDIALOG => {
            // DialogBoxParamW supplies the live shared reference from Dialog::show.
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, lp);
            if lp == 0
                || GetWindowLongPtrW(hwnd, GWLP_USERDATA) != lp
                || !initialize(hwnd, &*(lp as *const Dialog))
            {
                finish(hwnd, -1);
            }
            1
        }
        WM_CLOSE => {
            finish(hwnd, IDCANCEL);
            1
        }
        WM_COMMAND => match (wp & 0xffff) as i32 {
            IDCANCEL => {
                finish(hwnd, IDCANCEL);
                1
            }
            IDOK => {
                let Some(dialog) =
                    (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Dialog).as_ref()
                else {
                    return 0;
                };
                if matches!(dialog.template, ENTER | CHAT) {
                    let mut buffer = Zeroizing::new([0u16; 1026]);
                    let len = GetDlgItemTextW(hwnd, EDIT, buffer.as_mut_ptr(), buffer.len() as i32)
                        as usize;
                    let parsed = if dialog.template == CHAT {
                        let bytes = Zeroizing::new(
                            buffer[..len]
                                .iter()
                                .map(|&c| u8::try_from(c).unwrap_or(0))
                                .collect::<Vec<_>>(),
                        );
                        Secret::bearer(&bytes)
                    } else {
                        parse_input(&buffer[..len])
                    };
                    let Some(key) = parsed else {
                        SetDlgItemTextW(hwnd, ERROR, wide(&dialog.invalid).as_ptr());
                        SendMessageW(hwnd, WM_NEXTDLGCTL, GetDlgItem(hwnd, EDIT) as usize, 1);
                        SendDlgItemMessageW(hwnd, EDIT, EM_SETSEL, 0, -1);
                        return 1;
                    };
                    dialog.result.set(Some(key));
                }
                finish(hwnd, IDOK);
                1
            }
            _ => 0,
        },
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_locales_have_complete_native_labels_and_only_show_the_mask() {
        for locale in [Locale::En, Locale::Vi] {
            let mask = "•••• z9_0";
            let add = Dialog::new(locale, ENTER, None).unwrap();
            assert!(add.hint.contains("Windows Credential Manager"));
            for template in [ENTER, DELETE] {
                let dialog = Dialog::new(locale, template, Some(mask)).unwrap();
                assert!(dialog.hint.contains(mask));
                assert!(!dialog.hint.contains("{{"));
                assert!(
                    !dialog.title.is_empty()
                        && !dialog.cancel.is_empty()
                        && !dialog.submit.is_empty()
                );
            }
        }
    }

    #[test]
    fn native_input_rejects_truncation_and_non_ascii_without_lossy_conversion() {
        assert!(parse_input(&[65; MAX_LENGTH]).is_some());
        assert!(parse_input(&[65; MAX_LENGTH + 1]).is_none());
        assert!(parse_input(&[0x141; 32]).is_none());
        assert!(parse_input(&[0xD800; 32]).is_none());
    }
}
