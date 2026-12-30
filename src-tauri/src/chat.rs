//! Saved Chat Completions connections. Only main manages profiles. Quick may list, translate and cancel.
use crate::{
    credentials::{
        chat::{Key, OperationGuard},
        Entry,
    },
    gemini::{bounded, Text},
};
#[cfg(test)]
mod tests;
use futures_util::future::{AbortHandle, Abortable};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    fs,
    io::Write,
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{
    ipc::{InvokeBody, Request},
    Manager, WebviewWindow,
};
use uuid::Uuid;
type Result<T> = std::result::Result<T, &'static str>;
const BAD: &str = "chatInvalid";
const STORE: &str = "chatStore";
const KEY: &str = "chatVault";
const CHANGED: &str = "chatChanged";
const INVALID: &str = "chatResponse";
const CANCEL: &str = "chatCancelled";

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Draft {
    name: String,
    base: String,
    model: String,
    quality: String,
}
fn model_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 200 && s.bytes().all(|b| b.is_ascii_graphic())
}
fn base_url(raw: &str) -> Result<String> {
    if raw.len() > 512
        || raw.contains(['?', '#', '@', '\\', '%'])
        || !raw.bytes().all(|b| b.is_ascii_graphic())
        || raw.split('/').any(|s| matches!(s, "." | ".."))
        || !raw
            .split_once("://")
            .is_some_and(|(_, r)| !r.starts_with('/'))
    {
        return Err("chatUrl");
    }
    let u = Url::parse(raw).map_err(|_| "chatUrl")?;
    let local = matches!(u.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"));
    if !(u.scheme() == "https" || local && u.scheme() == "http")
        || u.host_str().is_none()
        || u.port() == Some(0)
    {
        return Err("chatUrl");
    }
    let base = u.as_str().trim_end_matches('/');
    if base.ends_with("/chat/completions") || base.ends_with("/models") || base.len() > 512 {
        return Err("chatUrl");
    }
    Ok(base.into())
}
impl Draft {
    fn checked(mut self) -> Result<Self> {
        self.base = base_url(&self.base)?;
        if self.name.trim().is_empty()
            || self.name.trim() != self.name
            || self.name.encode_utf16().count() > 60
            || self.name.chars().any(|c| {
                c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
            || (!self.model.is_empty() && !model_ok(&self.model))
            || (!self.quality.is_empty() && !model_ok(&self.quality))
        {
            return Err(BAD);
        }
        Ok(self)
    }
    fn model(&self, quality: bool) -> &str {
        if quality && !self.quality.is_empty() {
            &self.quality
        } else {
            &self.model
        }
    }
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Profile {
    id: String,
    revision: String,
    config: Draft,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Store {
    version: u8,
    profiles: Vec<Profile>,
}
fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
fn uuid() -> String {
    Uuid::new_v4().simple().to_string()
}
impl Store {
    fn load(path: &Path) -> Result<Self> {
        let data = match fs::read(path) {
            Ok(v) if v.len() < 131072 => v,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Self {
                    version: 1,
                    profiles: vec![],
                })
            }
            _ => return Err(STORE),
        };
        let store: Self = serde_json::from_slice(&data).map_err(|_| STORE)?;
        if store.version != 1 || store.profiles.len() > 32 {
            return Err(STORE);
        }
        for (i, p) in store.profiles.iter().enumerate() {
            if !valid_id(&p.id)
                || !valid_id(&p.revision)
                || p.config.clone().checked().map_err(|_| STORE)?.base != p.config.base
                || store.profiles[..i].iter().any(|other| other.id == p.id)
            {
                return Err(STORE);
            }
        }
        Ok(store)
    }
    fn commit(&self, path: &Path) -> Result<()> {
        let bytes = serde_json::to_vec(self).map_err(|_| STORE)?;
        let temp = path.with_extension(uuid());
        let mut file = fs::File::create_new(&temp).map_err(|_| STORE)?;
        let saved = file.write_all(&bytes).and_then(|_| file.sync_all());
        drop(file);
        if saved.and_then(|_| fs::rename(&temp, path)).is_err() {
            let _ = fs::remove_file(temp);
            return Err(STORE);
        }
        if fs::read(path).map_err(|_| STORE)? != bytes {
            return Err(STORE);
        }
        Ok(())
    }
    fn list(&self) -> Result<Value> {
        let mut profiles = Vec::new();
        for p in &self.profiles {
            let key = p.key().read().map_err(|_| KEY)?;
            profiles.push(json!({
                "id":p.id,"revision":p.stamp(key.as_ref()),
                "config":p.config,"configured":key.is_some()
            }));
        }
        Ok(Value::Array(profiles))
    }
    fn find(&self, target: &Target) -> Result<(usize, Option<Entry>)> {
        let i = self
            .profiles
            .iter()
            .position(|p| p.id == target.id)
            .ok_or(CHANGED)?;
        let p = &self.profiles[i];
        let key = p.key().read().map_err(|_| KEY)?;
        if target.revision != p.stamp(key.as_ref()) {
            return Err(CHANGED);
        }
        Ok((i, key))
    }
    fn save(&mut self, target: Option<Target>, config: Draft) -> Result<String> {
        let config = config.checked()?;
        if self.profiles.iter().any(|p| {
            p.config.name.to_lowercase() == config.name.to_lowercase()
                && !target.as_ref().is_some_and(|t| t.id == p.id)
        }) {
            return Err("chatDuplicate");
        }
        if let Some(target) = target {
            let (i, _) = self.find(&target)?;
            let p = &mut self.profiles[i];
            if p.config.base != config.base {
                p.key().clear().map_err(|_| KEY)?
            }
            p.config = config;
            p.revision = uuid();
            Ok(p.id.clone())
        } else {
            if self.profiles.len() >= 32 {
                return Err("chatLimit");
            }
            let id = uuid();
            self.profiles.push(Profile {
                id: id.clone(),
                revision: uuid(),
                config,
            });
            Ok(id)
        }
    }
    fn delete(&mut self, target: &Target) -> Result<()> {
        let (i, _) = self.find(target)?;
        self.profiles[i].key().clear().map_err(|_| KEY)?;
        self.profiles.remove(i);
        Ok(())
    }
}
impl Profile {
    fn key(&self) -> Key {
        Key::new(&self.id, &self.config.base)
    }
    fn stamp(&self, key: Option<&Entry>) -> String {
        format!("{}-{}", self.revision, key.map_or(0, Entry::revision))
    }
}
#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Target {
    id: String,
    revision: String,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    List,
    Save {
        target: Option<Target>,
        config: Draft,
    },
    Delete {
        target: Target,
    },
    Key {
        target: Target,
        vi: bool,
    },
    Clear {
        target: Target,
    },
    Models {
        id: String,
        target: Target,
    },
    Sample {
        id: String,
        target: Target,
        quality: bool,
    },
    Translate {
        id: String,
        target: Target,
        payload: Box<Text>,
    },
    Cancel {
        id: String,
    },
}
#[derive(Default)]
struct Running {
    active: Option<(String, AbortHandle)>,
    cancelled: VecDeque<String>,
}
#[derive(Default)]
pub(crate) struct Tasks(Mutex<Running>);
impl Tasks {
    fn cancel(&self, id: String) -> Result<Value> {
        let mut r = self.0.lock().map_err(|_| CANCEL)?;
        if r.active.as_ref().is_some_and(|(s, _)| *s == id) {
            if let Some((_, handle)) = r.active.take() {
                handle.abort()
            }
        }
        if r.cancelled.len() >= 32 {
            r.cancelled.pop_front();
        }
        r.cancelled.push_back(id);
        Ok(Value::Null)
    }
    async fn run(
        &self,
        id: String,
        work: impl std::future::Future<Output = Result<Value>>,
    ) -> Result<Value> {
        let (handle, registration) = AbortHandle::new_pair();
        {
            let mut r = self.0.lock().map_err(|_| CANCEL)?;
            if r.cancelled.contains(&id) {
                return Err(CANCEL);
            }
            if r.active.is_some() {
                return Err("chatBusy");
            }
            r.active = Some((id.clone(), handle.clone()))
        }
        let result = Abortable::new(work, registration).await;
        let mut r = self.0.lock().map_err(|_| CANCEL)?;
        if handle.is_aborted() {
            return Err(CANCEL);
        }
        r.active = None;
        result.map_err(|_| CANCEL)?
    }
}
fn status(code: u16, listing: bool) -> &'static str {
    match code {
        401 | 403 => "chatDenied",
        404 | 405 | 501 if listing => "chatNoList",
        404 => "chatMissing",
        408 | 504 => "chatGateway",
        429 => "chatRate",
        300..=399 => "chatRedirect",
        500..=599 => "chatDown",
        _ => "chatRejected",
    }
}
fn answer(v: &Value) -> Result<String> {
    let first = &v["choices"][0];
    let finish = &first["finish_reason"];
    match finish.as_str() {
        Some("length") => return Err("chatShort"),
        Some("content_filter") => return Err("chatRefused"),
        Some("stop") => {}
        None if finish.is_null() => {}
        _ => return Err(INVALID),
    }
    let message = &first["message"];
    if !message["refusal"].is_null() && message["refusal"] != "" {
        return Err("chatRefused");
    }
    if (!message["role"].is_null() && message["role"] != "assistant")
        || !message["function_call"].is_null()
        || (!message["tool_calls"].is_null()
            && !message["tool_calls"].as_array().is_some_and(Vec::is_empty))
    {
        return Err(INVALID);
    }
    // Some compatible endpoints split a single answer across ordered text parts.
    // Never return a partial answer or expose reasoning, tools or other media.
    let text = match &message["content"] {
        Value::String(text) => text.clone(),
        Value::Array(parts) => {
            let mut text = String::new();
            for part in parts {
                match part["type"].as_str() {
                    Some("refusal") => return Err("chatRefused"),
                    Some("text") => text.push_str(part["text"].as_str().ok_or(INVALID)?),
                    _ => return Err(INVALID),
                }
            }
            text
        }
        _ => return Err(INVALID),
    };
    if text.trim().is_empty() || text.contains('\0') || text.encode_utf16().count() > 100000 {
        return Err(INVALID);
    }
    Ok(text)
}
fn body(model: &str, content: &str) -> Value {
    json!({"model":model,"messages":[{"role":"user","content":content}]})
}
fn network(e: reqwest::Error) -> &'static str {
    if e.is_timeout() {
        "chatTimeout"
    } else {
        "chatNetwork"
    }
}
// One bounded transport slot for the last verified profile. Never put an
// Authorization header on the client. Its key is loaded for each request.
#[derive(Default)]
struct Connections(Mutex<Option<(Target, String, Client)>>);
impl Connections {
    fn get(
        &self,
        target: &Target,
        base: &str,
        builder: impl FnOnce() -> reqwest::ClientBuilder,
    ) -> Result<Client> {
        let mut slot = self.0.lock().map_err(|_| STORE)?;
        if let Some((saved, url, client)) = slot.as_ref() {
            if saved == target && url == base {
                return Ok(client.clone());
            }
        }
        let client = build_client(builder())?;
        *slot = Some((target.clone(), base.to_owned(), client.clone()));
        Ok(client)
    }

    fn clear(&self) -> Result<()> {
        self.0.lock().map_err(|_| STORE)?.take();
        Ok(())
    }
}

fn build_client(builder: reqwest::ClientBuilder) -> Result<Client> {
    builder
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(10))
        .pool_idle_timeout(Duration::from_secs(60))
        .pool_max_idle_per_host(2)
        .build()
        .map_err(network)
}

#[derive(Default)]
struct Report {
    status: Option<u16>,
    retry: Option<u32>,
    sent: Option<Instant>,
    headers_ms: Option<u64>,
}
impl Report {
    fn headers(&mut self, code: u16, headers: &reqwest::header::HeaderMap) {
        self.headers_ms = self.sent.map(|t| t.elapsed().as_millis() as u64);
        self.status = Some(code);
        self.retry = crate::retry_after::seconds(code, headers);
    }

    fn receipt(&self, start: Instant) -> Value {
        json!({
            "ms": start.elapsed().as_millis(),
            "prepareMs": self.sent.map(|s| s.duration_since(start).as_millis()),
            "headersMs": self.headers_ms,
            "status": self.status,
            "retryAfter": self.retry,
            "attempted": self.sent.is_some()
        })
    }
}
#[cfg(test)]
async fn send(config: &Draft, key: Option<&Entry>, data: Option<Value>) -> Result<Value> {
    send_with(Client::builder(), config, key, data).await
}
#[cfg(test)]
async fn send_with(
    builder: reqwest::ClientBuilder,
    config: &Draft,
    key: Option<&Entry>,
    data: Option<Value>,
) -> Result<Value> {
    exchange(
        &build_client(builder)?,
        config,
        key,
        data,
        &mut Report::default(),
    )
    .await
}
async fn exchange(
    client: &Client,
    config: &Draft,
    key: Option<&Entry>,
    data: Option<Value>,
    report: &mut Report,
) -> Result<Value> {
    let listing = data.is_none();
    if key.is_some() && !config.base.starts_with("https://") {
        return Err("chatUrl");
    }
    let mut request = if let Some(payload) = data {
        client
            .post(format!("{}/chat/completions", config.base))
            .header("Content-Type", "application/json")
            .body(payload.to_string())
    } else {
        client.get(format!("{}/models", config.base))
    };
    if let Some(k) = key {
        request = request.header(reqwest::header::AUTHORIZATION, k.bearer().map_err(|_| KEY)?)
    }
    // Listing and generation share sockets but have independent deadlines.
    request = request.timeout(Duration::from_secs(if listing { 15 } else { 120 }));
    report.sent = Some(Instant::now());
    let mut res = request.send().await.map_err(network)?;
    report.headers(res.status().as_u16(), res.headers());
    if !res.status().is_success() {
        return Err(status(res.status().as_u16(), listing));
    }
    let mut bytes = Vec::new();
    while let Some(part) = res.chunk().await.map_err(network)? {
        if bytes.len() + part.len() > 1048576 {
            return Err(INVALID);
        }
        bytes.extend_from_slice(&part);
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if key.is_some_and(|k| k.contains_key(&bytes) || k.contains_key(value.to_string().as_bytes())) {
        return Err(INVALID);
    }
    if listing {
        let mut models = value["data"]
            .as_array()
            .ok_or(INVALID)?
            .iter()
            .filter_map(|row| row["id"].as_str())
            .filter(|s| model_ok(s))
            .take(500)
            .collect::<Vec<_>>();
        models.sort_unstable();
        models.dedup();
        Ok(json!(models))
    } else {
        let text = answer(&value)?;
        if key.is_some_and(|k| k.contains_key(text.as_bytes())) {
            return Err(INVALID);
        }
        Ok(Value::String(text))
    }
}
async fn local<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OperationGuard::chat().map_err(|_| "chatBusy")?;
        work()
    })
    .await
    .map_err(|_| STORE)?
}
#[derive(Default)]
pub(crate) struct WindowTasks {
    main: Tasks,
    quick: Tasks,
    connections: Connections,
}
impl WindowTasks {
    fn for_action(&self, label: &str, action: &Action) -> Result<&Tasks> {
        match label {
            "main" => Ok(&self.main),
            "quick"
                if matches!(
                    action,
                    Action::List | Action::Translate { .. } | Action::Cancel { .. }
                ) =>
            {
                Ok(&self.quick)
            }
            _ => Err(BAD),
        }
    }
}

#[tauri::command]
pub(crate) async fn chat_request(
    window: WebviewWindow,
    request: Request<'_>,
    windows: tauri::State<'_, WindowTasks>,
) -> Result<Value> {
    let InvokeBody::Json(v) = request.body() else {
        return Err(BAD);
    };
    if !bounded(v, 0, &mut 220000) {
        return Err(BAD);
    }
    let action: Action = serde_json::from_value(v.clone()).map_err(|_| BAD)?;
    let tasks = windows.for_action(window.label(), &action)?;
    let dir = window
        .app_handle()
        .path()
        .app_local_data_dir()
        .map_err(|_| STORE)?;
    let path = dir.join("chat-profiles-v1.json");
    let (id, target, payload) = match action {
        Action::Cancel { id } if valid_id(&id) => return tasks.cancel(id),
        Action::Models { id, target } => (id, target, None),
        Action::Sample {
            id,
            target,
            quality,
        } => (
            id,
            target,
            Some((
                quality,
                "Translate from English to Vietnamese. Reply with only the translation.\nHello!"
                    .to_owned(),
            )),
        ),
        Action::Translate {
            id,
            target,
            payload,
        } => (id, target, Some(payload.chat_prompt().ok_or(BAD)?)),
        other => {
            if !matches!(other, Action::List) {
                windows.connections.clear()?;
            }
            return local(move || {
                let mut store = Store::load(&path)?;
                let mut selected = None;
                match other {
                    Action::List => {}
                    Action::Save { target, config } => {
                        fs::create_dir_all(dir).map_err(|_| STORE)?;
                        selected = Some(store.save(target, config)?);
                        store.commit(&path)?
                    }
                    Action::Delete { target } => {
                        store.delete(&target)?;
                        store.commit(&path)?
                    }
                    Action::Key { target, vi } => {
                        let (i, _) = store.find(&target)?;
                        let p = &store.profiles[i];
                        if !p.config.base.starts_with("https://") {
                            return Err("chatUrl");
                        }
                        p.key()
                            .prompt(&window, &p.config.base, vi)
                            .map_err(|_| KEY)?
                    }
                    Action::Clear { target } => {
                        let (i, _) = store.find(&target)?;
                        store.profiles[i].key().clear().map_err(|_| KEY)?
                    }
                    _ => return Err(BAD),
                }
                Ok(json!({"profiles":store.list()?,"selected":selected}))
            })
            .await;
        }
    };
    if !valid_id(&id) {
        return Err(BAD);
    }
    let connections = &windows.connections;
    tasks
        .run(id, async move {
            let start = Instant::now();
            let check = path.clone();
            let (config, key, target) = local(move || {
                let store = Store::load(&check)?;
                let (i, key) = store.find(&target)?;
                Ok((store.profiles[i].config.clone(), key, target))
            })
            .await?;
            if payload.is_some() && config.model.is_empty() {
                return Err(BAD);
            }
            let data = payload.map(|(quality, prompt)| body(config.model(quality), &prompt));
            let mut report = Report::default();
            let client = connections.get(&target, &config.base, Client::builder)?;
            let result = exchange(&client, &config, key.as_ref(), data, &mut report).await;
            drop(key);
            local(move || Store::load(&path)?.find(&target).map(|_| ())).await?;
            let mut receipt = report.receipt(start);
            match result {
                Ok(value) => receipt["value"] = value,
                Err(code) => receipt["failure"] = json!(code),
            }
            Ok(receipt)
        })
        .await
}
