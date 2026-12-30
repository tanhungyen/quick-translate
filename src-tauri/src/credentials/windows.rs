use super::{Entry, KeyError, Secret, Vault};
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, ERROR_NOT_FOUND, HANDLE, WAIT_ABANDONED, WAIT_OBJECT_0,
        WAIT_TIMEOUT,
    },
    Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    },
    System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
};
use zeroize::Zeroize;

const TARGET: &str = "com.quicktranslate.desktop/Gemini/ApiKey";

pub(super) fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

// Serialize local Quick Translate instances without queueing a second prompt behind the first.
pub(crate) struct OperationGuard(HANDLE);

impl OperationGuard {
    pub(crate) fn acquire() -> Result<Self, KeyError> {
        Self::named(r"Local\com.quicktranslate.desktop.GeminiKey")
    }
    pub(crate) fn chat() -> Result<Self, KeyError> {
        Self::named(r"Local\com.quicktranslate.desktop.ChatProfiles")
    }
    fn named(name: &str) -> Result<Self, KeyError> {
        let name = wide(name);
        // SAFETY: name is terminated and the handle is closed on every exit path.
        unsafe {
            let handle = CreateMutexW(null(), 0, name.as_ptr());
            if handle.is_null() {
                return Err(KeyError::Unavailable);
            }
            match WaitForSingleObject(handle, 0) {
                WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(Self(handle)),
                result => {
                    CloseHandle(handle);
                    Err(if result == WAIT_TIMEOUT {
                        KeyError::Busy
                    } else {
                        KeyError::Unavailable
                    })
                }
            }
        }
    }
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        // SAFETY: this non-Send guard is released on the acquiring thread.
        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}

pub(super) struct WindowsVault {
    target: Vec<u16>,
}

impl WindowsVault {
    pub(super) fn chat(target: &str) -> Self {
        Self {
            target: wide(target),
        }
    }
    pub(super) fn gemini() -> Self {
        Self {
            target: wide(TARGET),
        }
    }
}

// Own one successful CredReadW allocation including the blob. Never enumerate the vault.
struct NativeEntry(*mut CREDENTIALW);

impl Drop for NativeEntry {
    fn drop(&mut self) {
        // SAFETY: CredReadW returns a single writable block, valid until CredFree.
        unsafe {
            let entry = &*self.0;
            if !entry.CredentialBlob.is_null() && entry.CredentialBlobSize > 0 {
                std::slice::from_raw_parts_mut(
                    entry.CredentialBlob,
                    entry.CredentialBlobSize as usize,
                )
                .zeroize();
            }
            CredFree(self.0.cast());
        }
    }
}

impl Vault for WindowsVault {
    fn read(&self) -> Result<Option<Entry>, KeyError> {
        let mut ptr = null_mut();
        // SAFETY: target is NUL-terminated, ptr is an out parameter. The guard owns the
        // successful result and the copy in Secret is zeroized separately.
        unsafe {
            if CredReadW(self.target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) == 0 {
                return if GetLastError() == ERROR_NOT_FOUND {
                    Ok(None)
                } else {
                    Err(KeyError::ReadFailed)
                };
            }
            if ptr.is_null() {
                return Err(KeyError::ReadFailed);
            }
            let allocation = NativeEntry(ptr);
            let entry = &*allocation.0;
            if entry.CredentialBlob.is_null() || entry.Persist != CRED_PERSIST_LOCAL_MACHINE {
                return Err(KeyError::ReadFailed);
            }
            let bytes =
                std::slice::from_raw_parts(entry.CredentialBlob, entry.CredentialBlobSize as usize);
            let key = if self.target == wide(TARGET) {
                Secret::parse(bytes)
            } else {
                Secret::bearer(bytes)
            }
            .ok_or(KeyError::ReadFailed)?;
            let modified = ((entry.LastWritten.dwHighDateTime as u64) << 32)
                | entry.LastWritten.dwLowDateTime as u64;
            Ok(Some(Entry { key, modified }))
        }
    }

    fn write(&self, key: &Secret) -> Result<(), KeyError> {
        let mut user = wide("Quick Translate");
        let entry = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: self.target.as_ptr().cast_mut(),
            UserName: user.as_mut_ptr(),
            CredentialBlob: key.0.as_ptr().cast_mut(),
            CredentialBlobSize: key.0.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: all fields are valid for the synchronous input-only CredWriteW call.
        if unsafe { CredWriteW(&entry, 0) } == 0 {
            return Err(KeyError::WriteFailed);
        }
        Ok(())
    }

    fn delete(&self) -> Result<(), KeyError> {
        // SAFETY: only the same fixed, terminated target and generic type can be removed.
        if unsafe { CredDeleteW(self.target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            return Err(KeyError::DeleteFailed);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn isolated_windows_vault_reopens_replaces_and_deletes_only_its_test_entry() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let target = format!(
            "com.quicktranslate.desktop/Tests/{}/{stamp}",
            std::process::id()
        );
        assert_ne!(target, TARGET);
        let open = || WindowsVault {
            target: wide(&target),
        };
        assert!(open().read().unwrap().is_none());
        struct Cleanup(WindowsVault);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = self.0.delete();
            }
        }
        let vault = open();
        let first = Secret::parse(&[b'x'; 32]).unwrap();
        let second = Secret::parse(&[b'y'; 40]).unwrap();
        vault.write(&first).unwrap();
        let cleanup = Cleanup(open());
        assert!(open().read().unwrap().unwrap().key.0 == first.0);
        vault.write(&second).unwrap();
        assert!(open().read().unwrap().unwrap().key.0 == second.0);
        drop(cleanup);
        assert!(open().read().unwrap().is_none());
    }
}
