//! Encrypted local history. Only main can read or manage it. Quick can commit a one-use permit.
mod crypto;
mod model;
mod native;
mod store;
#[cfg(test)]
mod tests;
use model::Action;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    ipc::{InvokeBody, Request},
    Emitter, Manager, WebviewWindow,
};
#[derive(Clone, Copy, Debug, serde::Serialize, PartialEq, Eq)]
#[serde(transparent)]
pub(crate) struct Error(&'static str);
type Result<T> = std::result::Result<T, Error>;
const BAD: Error = Error("historyInvalid");
const STORE: Error = Error("historyStore");
const VAULT: Error = Error("historyVault");
struct Permit {
    label: String,
    issued: Instant,
}
struct Session {
    ready: bool,
    private: bool,
    lock_checked: bool,
    locked: bool,
    permits: HashMap<String, Permit>,
    failed_unlocks: u32,
    next_unlock: Option<Instant>,
}
impl Default for Session {
    fn default() -> Self {
        Self {
            ready: false,
            private: true,
            lock_checked: false,
            locked: true,
            permits: HashMap::new(),
            failed_unlocks: 0,
            next_unlock: None,
        }
    }
}
#[derive(Default)]
pub(crate) struct History(Arc<Mutex<Session>>);
impl History {
    pub(crate) fn privacy(&self, private: bool) {
        if let Ok(mut s) = self.0.lock() {
            if s.private != private || !s.ready {
                s.permits.clear();
            }
            s.private = private;
            s.ready = true;
        }
    }
}
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|n| n.as_millis() as i64)
        .unwrap_or(0)
}
fn status(store: Option<&store::Store>, session: &mut Session) -> Result<Value> {
    let prefs = store
        .map(|s| s.preferences())
        .transpose()?
        .unwrap_or_default();
    let password = store.map(|s| s.password()).transpose()?.flatten().is_some();
    if !session.lock_checked {
        session.locked = password;
        session.lock_checked = true;
    }
    Ok(
        json!({"supported":true,"enabled":prefs.enabled,"private":session.private,"locked":session.locked,"hasPassword":password,"retentionDays":prefs.retention_days,"count":if session.locked{0}else{store.map(|s|s.count()).transpose()?.unwrap_or(0)}}),
    )
}
fn begin(s: &mut Session, label: &str, enabled: bool) -> Option<String> {
    s.permits.retain(|_, p| p.issued.elapsed().as_secs() < 900);
    if !s.ready || s.private || s.locked || !enabled {
        return None;
    }
    if s.permits.len() >= 128 {
        if let Some(oldest) = s
            .permits
            .iter()
            .min_by_key(|(_, p)| p.issued)
            .map(|(id, _)| id.clone())
        {
            s.permits.remove(&oldest);
        }
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    s.permits.insert(
        token.clone(),
        Permit {
            label: label.to_owned(),
            issued: Instant::now(),
        },
    );
    Some(token)
}
fn consume(s: &mut Session, label: &str, token: &str, enabled: bool) -> bool {
    let permit = s.permits.remove(token);
    s.ready
        && !s.private
        && !s.locked
        && enabled
        && permit.is_some_and(|p| p.label == label && p.issued.elapsed().as_secs() < 900)
}
fn local(locale: &str) -> Result<()> {
    if matches!(locale, "vi" | "en") {
        Ok(())
    } else {
        Err(BAD)
    }
}
fn run(
    window: &WebviewWindow,
    path: &Path,
    session: &mut Session,
    action: Action,
) -> Result<Value> {
    if let Action::Policy { private } = action {
        if session.private != private || !session.ready {
            session.permits.clear();
        }
        session.ready = true;
        session.private = private;
        return Ok(json!({"private":private}));
    }
    let create = matches!(action, Action::Configure { enabled: true, .. });
    if create && (!session.ready || session.private) {
        return Err(Error("historyPrivate"));
    }
    let store = store::Store::open(path, create, native::load_key)?;
    let current = status(store.as_ref(), session)?;
    match action {
        Action::Status => Ok(current),
        Action::Begin => {
            let enabled = current["enabled"].as_bool() == Some(true);
            if !session.private && !session.locked {
                if let Some(s) = store.as_ref() {
                    s.prune(now())?;
                }
            }
            Ok(json!({"token":begin(session,window.label(),enabled)}))
        }
        Action::Append { token, item } => {
            if token.len() != 32 {
                return Err(BAD);
            }
            if !consume(session, window.label(), &token, current["enabled"] == true) {
                return Ok(json!({"saved":false}));
            }
            Ok(json!({"saved":store.as_ref().ok_or(STORE)?.append(&item)?}))
        }
        Action::Configure {
            enabled,
            retention_days,
        } => {
            if session.locked {
                return Err(Error("historyLocked"));
            }
            if enabled && session.private {
                return Err(Error("historyPrivate"));
            }
            if !matches!(retention_days, None | Some(1 | 7 | 30 | 90)) {
                return Err(BAD);
            }
            session.permits.clear();
            if let Some(s) = store.as_ref() {
                s.configure(enabled, retention_days)?;
                if !session.private {
                    s.prune(now())?;
                }
            }
            status(store.as_ref(), session)
        }
        Action::Lock => {
            if !current["hasPassword"].as_bool().unwrap_or(false) {
                return Err(Error("historyPassword"));
            };
            session.locked = true;
            session.permits.clear();
            status(store.as_ref(), session)
        }
        Action::Unlock { locale } => {
            local(&locale)?;
            let s = store.as_ref().ok_or(STORE)?;
            let Some(record) = s.password()? else {
                session.locked = false;
                return status(store.as_ref(), session);
            };
            if session.next_unlock.is_some_and(|t| Instant::now() < t) {
                return Err(Error("historyBusy"));
            }
            let owner = window.hwnd().map_err(|_| STORE)?.0;
            if let Some(input) = native::password(owner, &locale, false)? {
                if !crypto::verify_password(&input, &record) {
                    session.failed_unlocks += 1;
                    session.next_unlock = Some(
                        Instant::now()
                            + std::time::Duration::from_secs(u64::from(
                                session.failed_unlocks.min(30),
                            )),
                    );
                    return Err(Error("historyPassword"));
                }
                session.failed_unlocks = 0;
                session.next_unlock = None;
                session.locked = false;
                session.permits.clear();
            }
            status(store.as_ref(), session)
        }
        Action::Password { locale, remove } => {
            local(&locale)?;
            if session.locked {
                return Err(Error("historyLocked"));
            }
            if session.private {
                return Err(Error("historyPrivate"));
            }
            let s = store.as_ref().ok_or(STORE)?;
            let owner = window.hwnd().map_err(|_| STORE)?.0;
            if let Some(old) = s.password()? {
                let Some(input) = native::password(owner, &locale, false)? else {
                    return status(store.as_ref(), session);
                };
                if !crypto::verify_password(&input, &old) {
                    return Err(Error("historyPassword"));
                }
            }
            if remove {
                s.set_password(None)?;
            } else {
                let Some(input) = native::password(owner, &locale, true)? else {
                    return status(store.as_ref(), session);
                };
                let Some(confirm) = native::password(owner, &locale, true)? else {
                    return status(store.as_ref(), session);
                };
                if input.as_slice() != confirm.as_slice() {
                    return Err(Error("historyPassword"));
                }
                s.set_password(Some(&crypto::password_record(&input)?))?;
            }
            session.permits.clear();
            status(store.as_ref(), session)
        }
        other => {
            if session.locked {
                return Err(Error("historyLocked"));
            }
            let Some(s) = store.as_ref() else {
                return match other {
                    Action::Query { query } => {
                        query.validate()?;
                        Ok(
                            json!({"items":[],"total":0,"page":query.page,"styles":[],"languages":[]}),
                        )
                    }
                    _ => Err(STORE),
                };
            };
            if !session.private {
                s.prune(now())?;
            }
            match other {
                Action::Query { query } => s.query(&query),
                Action::Favorite { id, favorite } => {
                    if session.private {
                        return Err(Error("historyPrivate"));
                    };
                    s.favorite(&id, favorite)?;
                    Ok(json!({"ok":true}))
                }
                Action::Remove { id, from, to, all } => {
                    session.permits.clear();
                    Ok(
                        json!({"removed":s.remove(id.as_deref(),from.as_deref(),to.as_deref(),all.unwrap_or(false))?}),
                    )
                }
                Action::Migrate { raw } => {
                    if session.private || current["enabled"] != true {
                        return Err(Error("historyPrivate"));
                    };
                    s.migrate(&raw, None)
                }
                Action::Export { query, locale } => {
                    local(&locale)?;
                    query.validate()?;
                    let Some(export_path) =
                        native::export_path(window.hwnd().map_err(|_| STORE)?.0, &locale)?
                    else {
                        return Ok(json!({"cancelled":true,"exported":0}));
                    };
                    if !export_path
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
                    {
                        return Err(BAD);
                    }
                    if std::fs::canonicalize(&export_path)
                        .ok()
                        .is_some_and(|selected| {
                            std::fs::canonicalize(path).ok().as_ref() == Some(&selected)
                        })
                    {
                        return Err(BAD);
                    }
                    // The path can only originate in the OS save dialog. Never accept paths over IPC.
                    let mut file = std::fs::OpenOptions::new()
                        .write(true)
                        .create(true)
                        .truncate(true)
                        .open(export_path)
                        .map_err(|_| STORE)?;
                    let count = s.export(&query, &mut file)?;
                    file.sync_all().map_err(|_| STORE)?;
                    Ok(json!({"cancelled":false,"exported":count}))
                }
                _ => Err(BAD),
            }
        }
    }
}
fn bounded(v: &Value, depth: usize, budget: &mut usize) -> bool {
    if depth > 8 {
        return false;
    }
    match v {
        Value::Object(fields) => {
            fields.len() <= 20
                && fields
                    .iter()
                    .all(|(k, v)| k.len() <= 32 && bounded(v, depth + 1, budget))
        }
        Value::Array(items) => {
            items.len() <= 100 && items.iter().all(|v| bounded(v, depth + 1, budget))
        }
        Value::String(s) => {
            if s.len() > *budget {
                return false;
            }
            *budget -= s.len();
            true
        }
        Value::Number(n) => n.as_f64().is_some_and(f64::is_finite),
        Value::Bool(_) | Value::Null => true,
    }
}
fn parse_action(v: &Value) -> Result<Action> {
    let fields = v.as_object().ok_or(BAD)?;
    let action = fields.get("action").and_then(Value::as_str).ok_or(BAD)?;
    let allowed: &[&str] = match action {
        "status" | "begin" | "lock" => &["action"],
        "policy" => &["action", "private"],
        "configure" => &["action", "enabled", "retentionDays"],
        "append" => &["action", "token", "item"],
        "query" => &["action", "query"],
        "favorite" => &["action", "id", "favorite"],
        "remove" => &["action", "id", "from", "to", "all"],
        "export" => &["action", "query", "locale"],
        "migrate" => &["action", "raw"],
        "unlock" => &["action", "locale"],
        "password" => &["action", "locale", "remove"],
        _ => return Err(BAD),
    };
    if fields.keys().any(|k| !allowed.contains(&k.as_str())) {
        return Err(BAD);
    }
    serde_json::from_value(v.clone()).map_err(|_| BAD)
}
#[tauri::command]
pub(crate) async fn history_request(
    window: WebviewWindow,
    request: Request<'_>,
    state: tauri::State<'_, History>,
) -> Result<Value> {
    let InvokeBody::Json(v) = request.body() else {
        return Err(BAD);
    };
    if !bounded(v, 0, &mut 16_500_000) {
        return Err(BAD);
    }
    let action = parse_action(v)?;
    if !action.allowed(window.label()) {
        return Err(BAD);
    }
    let changed = !matches!(
        action,
        Action::Status
            | Action::Policy { .. }
            | Action::Begin
            | Action::Query { .. }
            | Action::Export { .. }
    );
    let path = window
        .app_handle()
        .path()
        .app_local_data_dir()
        .map_err(|_| STORE)?
        .join("history-v1.sqlite3");
    let session = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = native::Guard::acquire()?;
        let mut session = session.lock().map_err(|_| STORE)?;
        let result = run(&window, &path, &mut session, action);
        if changed {
            let _ = window.app_handle().emit_to("main", "history-changed", ());
        }
        result
    })
    .await
    .map_err(|_| STORE)?
}
