use super::{
    crypto::{self, Key},
    Error, Result, STORE, VAULT,
};
use std::{
    cell::RefCell,
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, ERROR_NOT_FOUND, HANDLE, HWND, LPARAM, WAIT_ABANDONED,
        WAIT_OBJECT_0, WPARAM,
    },
    Security::Credentials::{
        CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    },
    System::{
        LibraryLoader::GetModuleHandleW,
        Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
    },
    UI::{
        Controls::{
            Dialogs::{
                GetSaveFileNameW, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT, OFN_PATHMUSTEXIST,
                OPENFILENAMEW,
            },
            EM_EMPTYUNDOBUFFER, EM_SETLIMITTEXT,
        },
        WindowsAndMessaging::{
            DialogBoxParamW, EndDialog, GetDlgItemTextW, GetWindowLongPtrW, SendDlgItemMessageW,
            SetDlgItemTextW, SetWindowLongPtrW, SetWindowTextW, GWLP_USERDATA, IDCANCEL, IDOK,
            WM_CLOSE, WM_COMMAND, WM_INITDIALOG,
        },
    },
};
use zeroize::{Zeroize, Zeroizing};
pub(super) fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
pub(super) struct Guard(HANDLE);
impl Guard {
    pub fn acquire() -> Result<Self> {
        let name = wide(r"Local\com.quicktranslate.desktop.History.v1");
        unsafe {
            let h = CreateMutexW(null(), 0, name.as_ptr());
            if h.is_null() {
                return Err(STORE);
            }
            if matches!(WaitForSingleObject(h, 0), WAIT_OBJECT_0 | WAIT_ABANDONED) {
                Ok(Self(h))
            } else {
                CloseHandle(h);
                Err(Error("historyBusy"))
            }
        }
    }
}
impl Drop for Guard {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}
const TARGET: &str = "com.quicktranslate.desktop/History/MasterKey/v1";
pub(super) fn load_key(create: bool) -> Result<Key> {
    load_target(TARGET, create)
}
fn load_target(target: &str, create: bool) -> Result<Key> {
    let name = wide(target);
    let mut p = null_mut();
    // SAFETY: the credential allocation is zeroed before CredFree.
    unsafe {
        if CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut p) != 0 {
            if p.is_null() {
                return Err(VAULT);
            }
            let e = &*p;
            let result = if e.CredentialBlobSize == 32
                && !e.CredentialBlob.is_null()
                && e.Persist == CRED_PERSIST_LOCAL_MACHINE
            {
                let mut k = Zeroizing::new([0; 32]);
                k.copy_from_slice(std::slice::from_raw_parts(e.CredentialBlob, 32));
                Ok(k)
            } else {
                Err(VAULT)
            };
            if !e.CredentialBlob.is_null() {
                std::slice::from_raw_parts_mut(e.CredentialBlob, e.CredentialBlobSize as usize)
                    .zeroize()
            }
            CredFree(p.cast());
            return result;
        }
        if GetLastError() != ERROR_NOT_FOUND || !create {
            return Err(VAULT);
        }
        let k = crypto::key();
        let mut user = wide("Quick Translate History");
        let e = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_ptr().cast_mut(),
            UserName: user.as_mut_ptr(),
            CredentialBlob: k.as_ptr().cast_mut(),
            CredentialBlobSize: 32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        if CredWriteW(&e, 0) == 0 {
            return Err(VAULT);
        }
        let verified = load_target(target, false)?;
        if verified.as_slice() != k.as_slice() {
            return Err(VAULT);
        }
        Ok(verified)
    }
}
fn copy(locale: &str, key: &str) -> Result<String> {
    let messages: serde_json::Value =
        serde_json::from_str(include_str!("../../../src/history.json")).map_err(|_| STORE)?;
    messages
        .get(locale)
        .and_then(|l| l.get(key))
        .and_then(|s| s.as_str())
        .map(str::to_owned)
        .ok_or(STORE)
}
struct PasswordDialog {
    title: String,
    hint: String,
    submit: String,
    cancel: String,
    invalid: String,
    result: RefCell<Option<Zeroizing<Vec<u8>>>>,
}
pub(super) fn password(
    owner: HWND,
    locale: &str,
    setting: bool,
) -> Result<Option<Zeroizing<Vec<u8>>>> {
    let d = PasswordDialog {
        title: copy(locale, "historyLockTitle")?,
        hint: copy(
            locale,
            if setting {
                "historyPasswordCreateHint"
            } else {
                "historyPasswordEnterHint"
            },
        )?,
        submit: copy(
            locale,
            if setting {
                "historyPasswordSet"
            } else {
                "historyUnlock"
            },
        )?,
        cancel: copy(locale, "historyCancel")?,
        invalid: copy(locale, "historyPasswordLength")?,
        result: RefCell::new(None),
    };
    let n = unsafe {
        DialogBoxParamW(
            GetModuleHandleW(null()),
            204usize as *const u16,
            owner,
            Some(password_proc),
            std::ptr::from_ref(&d) as LPARAM,
        )
    };
    match n {
        1 => Ok(d.result.into_inner()),
        2 => Ok(None),
        _ => Err(STORE),
    }
}
unsafe fn finish(hwnd: HWND, n: i32) {
    SetDlgItemTextW(hwnd, 103, [0u16].as_ptr());
    SendDlgItemMessageW(hwnd, 103, EM_EMPTYUNDOBUFFER, 0, 0);
    SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
    EndDialog(hwnd, n as isize);
}
unsafe extern "system" fn password_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> isize {
    match msg {
        WM_INITDIALOG => {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, lp);
            let d = &*(lp as *const PasswordDialog);
            SetWindowTextW(hwnd, wide(&d.title).as_ptr());
            SetDlgItemTextW(hwnd, 101, wide(&d.hint).as_ptr());
            SetDlgItemTextW(hwnd, IDOK, wide(&d.submit).as_ptr());
            SetDlgItemTextW(hwnd, IDCANCEL, wide(&d.cancel).as_ptr());
            SendDlgItemMessageW(hwnd, 103, EM_SETLIMITTEXT, 129, 0);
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
                let Some(d) =
                    (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const PasswordDialog).as_ref()
                else {
                    return 0;
                };
                let mut buf = Zeroizing::new([0u16; 131]);
                let n = GetDlgItemTextW(hwnd, 103, buf.as_mut_ptr(), 131) as usize;
                let text = String::from_utf16(&buf[..n]).ok().map(Zeroizing::new);
                if let Some(text) =
                    text.filter(|s| s.chars().count() >= 8 && s.encode_utf16().count() <= 128)
                {
                    *d.result.borrow_mut() = Some(Zeroizing::new(text.as_bytes().to_vec()));
                    finish(hwnd, IDOK)
                } else {
                    SetDlgItemTextW(hwnd, 104, wide(&d.invalid).as_ptr());
                }
                1
            }
            _ => 0,
        },
        _ => 0,
    }
}
pub(super) fn export_path(owner: HWND, locale: &str) -> Result<Option<std::path::PathBuf>> {
    let mut file = [0u16; 32768];
    let default = wide("Quick-Translate-history.json");
    file[..default.len()].copy_from_slice(&default);
    let filter = wide("JSON (*.json)\0*.json\0\0");
    let title = wide(&copy(locale, "historyExport")?);
    let extension = wide("json");
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner,
        lpstrFilter: filter.as_ptr(),
        lpstrFile: file.as_mut_ptr(),
        nMaxFile: file.len() as u32,
        lpstrTitle: title.as_ptr(),
        lpstrDefExt: extension.as_ptr(),
        Flags: OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        ..Default::default()
    };
    if unsafe { GetSaveFileNameW(&mut dialog) } == 0 {
        if unsafe { windows_sys::Win32::UI::Controls::Dialogs::CommDlgExtendedError() } == 0 {
            return Ok(None);
        }
        return Err(STORE);
    }
    let len = file.iter().position(|&c| c == 0).ok_or(STORE)?;
    Ok(Some(std::path::PathBuf::from(
        String::from_utf16(&file[..len]).map_err(|_| STORE)?,
    )))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn isolated_vault_roundtrip() {
        let target = format!(
            "com.quicktranslate.desktop/Tests/History/{}",
            uuid::Uuid::new_v4()
        );
        struct Cleanup(String);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                unsafe {
                    windows_sys::Win32::Security::Credentials::CredDeleteW(
                        wide(&self.0).as_ptr(),
                        CRED_TYPE_GENERIC,
                        0,
                    );
                }
            }
        }
        let _clean = Cleanup(target.clone());
        assert!(load_target(&target, false).is_err());
        let k = load_target(&target, true).unwrap();
        assert_eq!(
            k.as_slice(),
            load_target(&target, false).unwrap().as_slice()
        );
        assert_eq!(k.as_slice(), load_target(&target, true).unwrap().as_slice());
    }
}
