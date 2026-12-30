//! The WebView requests an operation. Only the native prompt can supply a secret.
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use zeroize::Zeroizing;

#[cfg(windows)]
mod dialog;
#[cfg(test)]
mod tests;
#[cfg(windows)]
mod windows;

const MIN_LENGTH: usize = 16;
const MAX_LENGTH: usize = 256;

// This type intentionally has no Debug, Display, Clone or Serialize implementation.
struct Secret(Zeroizing<Vec<u8>>);

impl Secret {
    #[cfg(windows)]
    fn bearer(bytes: &[u8]) -> Option<Self> {
        (!bytes.is_empty() && bytes.len() <= 1024 && bytes.iter().all(u8::is_ascii_graphic))
            .then(|| Self(Zeroizing::new(bytes.to_vec())))
    }
    fn parse(bytes: &[u8]) -> Option<Self> {
        if !(MIN_LENGTH..=MAX_LENGTH).contains(&bytes.len())
            || !bytes
                .iter()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        {
            return None;
        }
        Some(Self(Zeroizing::new(bytes.to_vec())))
    }

    fn masked(&self) -> String {
        let mut mask = String::from("•••• ");
        mask.extend(self.0[self.0.len() - 4..].iter().copied().map(char::from));
        mask
    }
}

pub(crate) struct Entry {
    key: Secret,
    modified: u64,
}

#[cfg(test)]
pub(crate) fn synthetic_entry() -> Entry {
    Entry {
        key: Secret::parse(&[b'q'; 32]).unwrap(),
        modified: 1,
    }
}

impl Entry {
    pub(crate) fn revision(&self) -> u64 {
        self.modified
    }

    // Only the fixed-origin native transport receives a header, never IPC or the WebView.
    pub(crate) fn api_header(&self) -> Result<reqwest::header::HeaderValue, KeyError> {
        let mut header = reqwest::header::HeaderValue::from_bytes(&self.key.0)
            .map_err(|_| KeyError::ReadFailed)?;
        header.set_sensitive(true);
        Ok(header)
    }

    pub(crate) fn contains_key(&self, data: &[u8]) -> bool {
        data.windows(self.key.0.len())
            .any(|w| w == self.key.0.as_slice())
    }
}

pub(crate) async fn load_for_gemini() -> Result<Option<Entry>, KeyError> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let _guard = windows::OperationGuard::acquire()?;
            windows::WindowsVault::gemini().read()
        })
        .await
        .map_err(|_| KeyError::Unavailable)?
    }
    #[cfg(not(windows))]
    Err(KeyError::Unavailable)
}

trait Vault {
    fn read(&self) -> Result<Option<Entry>, KeyError>;
    fn write(&self, key: &Secret) -> Result<(), KeyError>;
    fn delete(&self) -> Result<(), KeyError>;
}

trait Prompt {
    fn enter(&self, previous: Option<&str>) -> Result<Option<Secret>, KeyError>;
    fn confirm_delete(&self, masked: &str) -> Result<bool, KeyError>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Action {
    Status,
    Save,
    Replace,
    Delete,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Locale {
    Vi,
    En,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum KeyError {
    InvalidRequest,
    Unavailable,
    Busy,
    Changed,
    ReadFailed,
    WriteFailed,
    DeleteFailed,
    Unverified,
    DialogFailed,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Outcome {
    Checked,
    Saved,
    Replaced,
    Deleted,
    Cancelled,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    configured: bool,
    masked: Option<String>,
    outcome: Outcome,
}

impl Receipt {
    fn new(entry: Option<Entry>, outcome: Outcome) -> Self {
        Self {
            configured: entry.is_some(),
            masked: entry.map(|current| current.key.masked()),
            outcome,
        }
    }
}

// Check the whole request. Serde's default per-argument parsing would ignore extra fields.
fn parse_request(label: &str, body: &InvokeBody) -> Result<(Action, Locale), KeyError> {
    let InvokeBody::Json(serde_json::Value::Object(fields)) = body else {
        return Err(KeyError::InvalidRequest);
    };
    if label != "main" || fields.len() != 2 {
        return Err(KeyError::InvalidRequest);
    }
    let action = match fields.get("action").and_then(|v| v.as_str()) {
        Some("status") => Action::Status,
        Some("save") => Action::Save,
        Some("replace") => Action::Replace,
        Some("delete") => Action::Delete,
        _ => return Err(KeyError::InvalidRequest),
    };
    let locale = match fields.get("locale").and_then(|v| v.as_str()) {
        Some("vi") => Locale::Vi,
        Some("en") => Locale::En,
        _ => return Err(KeyError::InvalidRequest),
    };
    Ok((action, locale))
}

fn run(action: Action, vault: &impl Vault, prompt: &impl Prompt) -> Result<Receipt, KeyError> {
    let current = vault.read()?;
    if action == Action::Status {
        return Ok(Receipt::new(current, Outcome::Checked));
    }
    let requires_existing = matches!(action, Action::Replace | Action::Delete);
    if current.is_some() != requires_existing {
        return Err(KeyError::Changed);
    }
    // Drop the previous raw key before the user spends time in either dialog.
    let modified = current.as_ref().map(|entry| entry.modified);
    let masked = current.map(|entry| entry.key.masked());
    let cancelled = || Ok(Receipt::new(vault.read()?, Outcome::Cancelled));
    let check_current = || {
        if vault.read()?.map(|entry| entry.modified) == modified {
            Ok(())
        } else {
            Err(KeyError::Changed)
        }
    };
    let verify = || vault.read().map_err(|_| KeyError::Unverified);

    if action == Action::Delete {
        if !prompt.confirm_delete(masked.as_deref().ok_or(KeyError::Changed)?)? {
            return cancelled();
        }
        check_current()?;
        vault.delete()?;
        if verify()?.is_some() {
            return Err(KeyError::Unverified);
        }
        return Ok(Receipt::new(None, Outcome::Deleted));
    }

    let Some(key) = prompt.enter(masked.as_deref())? else {
        return cancelled();
    };
    check_current()?;
    // A single upsert. Never delete the current entry before a replacement.
    vault.write(&key)?;
    let stored = verify()?.ok_or(KeyError::Unverified)?;
    if stored.key.0.as_slice() != key.0.as_slice() {
        return Err(KeyError::Unverified);
    }
    let outcome = if action == Action::Save {
        Outcome::Saved
    } else {
        Outcome::Replaced
    };
    Ok(Receipt::new(Some(stored), outcome))
}

#[tauri::command]
pub(crate) async fn gemini_key(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Receipt, KeyError> {
    let (action, locale) = parse_request(window.label(), request.body())?;
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = windows::OperationGuard::acquire()?;
            let owner = window.hwnd().map_err(|_| KeyError::DialogFailed)?.0;
            run(
                action,
                &windows::WindowsVault::gemini(),
                &dialog::NativePrompt { owner, locale },
            )
        })
        .await
        .map_err(|_| KeyError::Unavailable)?
    }
    #[cfg(not(windows))]
    {
        let _ = (action, locale);
        Err(KeyError::Unavailable)
    }
}

#[cfg(windows)]
pub(crate) mod chat {
    pub(crate) use super::windows::OperationGuard;
    use super::*;
    use sha2::{Digest, Sha256};
    pub(crate) struct Key(windows::WindowsVault);
    impl Key {
        #[cfg(test)]
        pub(crate) fn test_write(&self) -> Result<(), KeyError> {
            self.0.write(&synthetic_entry().key)
        }
        pub(crate) fn new(id: &str, base: &str) -> Self {
            let hash = Sha256::digest(base.as_bytes());
            Self(windows::WindowsVault::chat(&format!(
                "com.quicktranslate.desktop/Chat/{id}/{hash:x}"
            )))
        }
        pub(crate) fn read(&self) -> Result<Option<Entry>, KeyError> {
            self.0.read()
        }
        pub(crate) fn clear(&self) -> Result<(), KeyError> {
            if self.read()?.is_some() {
                self.0.delete()?;
                if self.read()?.is_some() {
                    return Err(KeyError::Unverified);
                }
            }
            Ok(())
        }
        pub(crate) fn prompt(
            &self,
            window: &tauri::WebviewWindow,
            base: &str,
            vi: bool,
        ) -> Result<(), KeyError> {
            let owner = window.hwnd().map_err(|_| KeyError::DialogFailed)?.0;
            if let Some(key) = dialog::chat(owner, if vi { Locale::Vi } else { Locale::En }, base)?
            {
                self.0.write(&key)?;
                if !self.read()?.is_some_and(|entry| entry.key.0 == key.0) {
                    return Err(KeyError::Unverified);
                }
            }
            Ok(())
        }
    }
    impl Entry {
        pub(crate) fn bearer(&self) -> Result<reqwest::header::HeaderValue, KeyError> {
            let mut bytes = Zeroizing::new(b"Bearer ".to_vec());
            bytes.extend_from_slice(&self.key.0);
            let mut value = reqwest::header::HeaderValue::from_bytes(&bytes)
                .map_err(|_| KeyError::ReadFailed)?;
            value.set_sensitive(true);
            Ok(value)
        }
    }
}
