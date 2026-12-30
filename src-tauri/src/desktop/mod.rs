//! Windows tray and compact editor. Native state contains no translation text.
mod placement;
mod windows;

use placement::{place, Area, Position};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
    WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub(crate) const QUICK: &str = "quick";
const TRAY: &str = "quick-translate";
const FAILED: &str = "quickFailed";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Locale {
    #[default]
    Vi,
    En,
}
impl Locale {
    fn name(self) -> &'static str {
        match self {
            Self::Vi => "vi",
            Self::En => "en",
        }
    }
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preferences {
    close_to_tray: bool,
    open_quick_on_launch: bool,
    quick_always_on_top: bool,
    quick_shortcut: String,
}

#[derive(Default)]
struct Session {
    configured: bool,
    launched: bool,
    tray_available: bool,
    ready: bool,
    pending_clipboard: Option<u32>,
    dispatched_clipboard: Option<u32>,
    preferences: Preferences,
    private: bool,
    locale: Locale,
}

impl Session {
    fn dispatch_clipboard(&mut self) -> bool {
        if !self.configured || !self.ready {
            return false;
        }
        if let Some(sequence) = self.pending_clipboard.take() {
            self.dispatched_clipboard = Some(sequence);
            return true;
        }
        false
    }
    fn close_quick(&mut self) {
        self.ready = false;
        self.pending_clipboard = None;
        self.dispatched_clipboard = None;
    }
    fn close_to_tray(&self) -> bool {
        self.configured && self.tray_available && self.preferences.close_to_tray
    }
    fn activate(&mut self, enabled: bool) -> bool {
        self.configured = enabled;
        if !enabled {
            self.pending_clipboard = None;
            self.dispatched_clipboard = None;
            return false;
        }
        let first = !self.launched;
        self.launched = true;
        first && self.preferences.open_quick_on_launch
    }
}

#[derive(Default)]
pub(crate) struct Desktop {
    session: Mutex<Session>,
    shortcut: Mutex<String>,
    opening: Mutex<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopStatus {
    active_shortcut: String,
    shortcut_conflict: bool,
    tray_available: bool,
}

fn text(locale: Locale, id: &str) -> String {
    static COPY: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
    let labels = COPY.get_or_init(|| {
        serde_json::from_str(include_str!("../../../src/quick.json")).expect("quick translations")
    });
    labels[locale.name()][id]
        .as_str()
        .unwrap_or("Quick Translate")
        .into()
}

fn tray_menu(
    app: &AppHandle,
    locale: Locale,
    private: bool,
    enabled: bool,
) -> tauri::Result<Menu<tauri::Wry>> {
    let button =
        |id, key, enabled| MenuItem::with_id(app, id, text(locale, key), enabled, None::<&str>);
    Menu::with_items(
        app,
        &[
            &button("qt-open", "quickTrayOpen", true)?,
            &button("qt-clipboard", "quickClipboard", enabled)?,
            &button("qt-screen", "quickTrayCapture", enabled)?,
            &CheckMenuItem::with_id(
                app,
                "qt-private",
                text(locale, "quickPrivate"),
                enabled,
                private,
                None::<&str>,
            )?,
            &button("qt-settings", "quickTraySettings", enabled)?,
            &PredefinedMenuItem::separator(app)?,
            &button("qt-exit", "quickTrayExit", true)?,
        ],
    )
}

pub(crate) fn setup(app: &AppHandle) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id(TRAY)
        .tooltip("Quick Translate")
        .menu(&tray_menu(app, Locale::Vi, false, false)?)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "qt-open" => {
                let _ = show_main(app);
            }
            "qt-clipboard" => launch_quick(app, true),
            "qt-screen" => {
                let _ = app.emit_to("main", "screen-start", ());
            }
            "qt-private" => {
                let state = app.state::<Desktop>();
                // The main editor commits this preference and sends back the actual value.
                let private = state
                    .session
                    .lock()
                    .ok()
                    .filter(|s| s.configured)
                    .map(|s| !s.private);
                if let Some(value) = private {
                    app.state::<crate::history::History>().privacy(value);
                    let _ = app.emit_to("main", "desktop-private", value);
                }
            }
            "qt-settings" => {
                let _ = show_main(app);
                let _ = app.emit_to("main", "desktop-settings", ());
            }
            "qt-exit" => exit(app),
            _ => (),
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn exit(app: &AppHandle) {
    if let Some(quick) = app.get_webview_window(QUICK) {
        if !quick.is_minimized().unwrap_or(true) && !quick.is_maximized().unwrap_or(true) {
            if let Ok(position) = quick.outer_position() {
                save_position(app, position);
            }
        }
    }
    app.exit(0);
}

fn show_main(app: &AppHandle) -> Result<()> {
    let window = app.get_webview_window("main").ok_or(FAILED)?;
    reveal(&window)
}
fn reveal(window: &WebviewWindow) -> Result<()> {
    window.unminimize().map_err(|_| FAILED)?;
    window.show().map_err(|_| FAILED)?;
    window.set_focus().map_err(|_| FAILED)
}

fn placement_path(app: &AppHandle) -> Option<PathBuf> {
    Some(
        app.path()
            .app_local_data_dir()
            .ok()?
            .join("quick-window-position.json"),
    )
}
fn saved_position(app: &AppHandle) -> Option<Position> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(placement_path(app)?)
        .ok()?
        .take(128)
        .read_to_end(&mut bytes)
        .ok()?;
    let [x, y] = serde_json::from_slice::<[i32; 2]>(&bytes).ok()?;
    Some(Position::new(x, y))
}
fn save_position(app: &AppHandle, position: Position) {
    if let Some(path) = placement_path(app) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(value) = serde_json::to_vec(&[position.x, position.y]) {
            let _ = std::fs::write(path, value);
        }
    }
}
fn restore(window: &WebviewWindow, desired: Position) {
    if let (Ok(size), Ok(monitors)) = (window.outer_size(), window.available_monitors()) {
        let primary = window
            .primary_monitor()
            .ok()
            .flatten()
            .or_else(|| monitors.first().cloned());
        if let Some(primary) = primary {
            let areas = monitors.iter().map(Area::from).collect::<Vec<_>>();
            let _ = window.set_position(place(desired, size, &areas, Area::from(&primary)));
        }
    }
}

fn launch_quick(app: &AppHandle, clipboard: bool) {
    // Record only the version at the explicit tray click. A later clipboard change
    // during WebView startup must not cause a different text to be sent.
    let sequence = clipboard.then(windows::clipboard_sequence);
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if open_quick(&app, sequence).is_err() {
            let _ = app.emit_to("main", "desktop-error", ());
        }
    });
}

fn open_quick(app: &AppHandle, sequence: Option<u32>) -> Result<()> {
    let state = app.state::<Desktop>();
    let _opening = state.opening.lock().map_err(|_| FAILED)?;
    let (locale, on_top) = {
        let mut session = state.session.lock().map_err(|_| FAILED)?;
        if !session.configured {
            return Err(FAILED);
        }
        if sequence.is_some() {
            session.pending_clipboard = sequence;
        }
        (session.locale, session.preferences.quick_always_on_top)
    };
    let result = (|| {
        let window = if let Some(win) = app.get_webview_window(QUICK) {
            if let Ok(position) = win.outer_position() {
                restore(&win, position);
            }
            win
        } else {
            let win = WebviewWindowBuilder::new(app, QUICK, WebviewUrl::App("index.html".into()))
                .title(text(locale, "quickTitle"))
                .visible(false)
                .center()
                .inner_size(490., 612.)
                .min_inner_size(370., 460.)
                .always_on_top(on_top)
                .disable_drag_drop_handler()
                .build()
                .map_err(|_| FAILED)?;
            if let Some(position) = saved_position(app) {
                restore(&win, position);
            }
            win
        };
        reveal(&window)?;
        if sequence.is_some() {
            deliver_clipboard(app)?;
        }
        Ok(())
    })();
    if result.is_err() && sequence.is_some() {
        if let Ok(mut session) = state.session.lock() {
            session.pending_clipboard = None;
        }
    }
    result
}

fn deliver_clipboard(app: &AppHandle) -> Result<()> {
    let state = app.state::<Desktop>();
    let deliver = {
        let mut session = state.session.lock().map_err(|_| FAILED)?;
        session.dispatch_clipboard()
    };
    if deliver {
        app.emit_to(QUICK, "quick-clipboard", ())
            .map_err(|_| FAILED)?;
    }
    Ok(())
}

pub(crate) fn window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let state = app.state::<Desktop>();
    match (window.label(), event) {
        ("main", WindowEvent::CloseRequested { api, .. }) => {
            let close_to_tray = state.session.lock().is_ok_and(|s| s.close_to_tray());
            if close_to_tray && app.tray_by_id(TRAY).is_some() && window.hide().is_ok() {
                api.prevent_close();
            }
        }
        ("main", WindowEvent::Destroyed) => exit(app),
        (QUICK, WindowEvent::CloseRequested { .. }) => {
            if window.is_minimized().unwrap_or(true) || window.is_maximized().unwrap_or(true) {
                return;
            }
            if let Ok(position) = window.outer_position() {
                save_position(app, position);
            }
        }
        (QUICK, WindowEvent::Destroyed) => {
            if let Ok(mut session) = state.session.lock() {
                session.close_quick();
            }
            app.state::<crate::gemini::QuickJobs>().clear();
        }
        _ => (),
    }
}

fn require(window: &WebviewWindow, label: &str) -> Result<()> {
    if window.label() == label {
        Ok(())
    } else {
        Err(FAILED)
    }
}

#[tauri::command]
pub(crate) async fn desktop_sync(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    preferences: Preferences,
    locale: Locale,
    private: bool,
    enabled: bool,
) -> Result<DesktopStatus> {
    require(&window, "main")?;
    if !crate::screen::valid_key(&preferences.quick_shortcut) {
        return Err("screenInvalidKey");
    }
    let app = window.app_handle();
    let wanted = if enabled {
        preferences.quick_shortcut.as_str()
    } else {
        ""
    };
    let (active_shortcut, shortcut_conflict) = {
        let mut active = state.shortcut.lock().map_err(|_| FAILED)?;
        let screen = app.state::<crate::screen::Screen>();
        let _registration = screen.registration.lock().map_err(|_| FAILED)?;
        let manager = app.global_shortcut();
        let conflict = if wanted == *active {
            false
        } else if !wanted.is_empty()
            && (manager.is_registered(wanted)
                || manager
                    .on_shortcut(wanted, |app, _, event| {
                        if event.state == ShortcutState::Pressed {
                            launch_quick(app, false);
                        }
                    })
                    .is_err())
        {
            true
        } else if !active.is_empty() && manager.unregister(active.as_str()).is_err() {
            if !wanted.is_empty() {
                let _ = manager.unregister(wanted);
            }
            true
        } else {
            *active = wanted.into();
            false
        };
        (active.clone(), conflict)
    };
    let (open_on_launch, menu_changed, appearance_changed) = {
        let mut session = state.session.lock().map_err(|_| FAILED)?;
        let menu = !session.tray_available
            || session.configured != enabled
            || session.locale != locale
            || session.private != private;
        let appearance = session.locale != locale
            || session.preferences.quick_always_on_top != preferences.quick_always_on_top;
        session.preferences = preferences.clone();
        let open = session.activate(enabled);
        session.locale = locale;
        session.private = private;
        app.state::<crate::history::History>().privacy(private);
        (open, menu, appearance)
    };
    let tray_available = app.tray_by_id(TRAY).is_some_and(|tray| {
        !menu_changed
            || tray_menu(app, locale, private, enabled)
                .and_then(|menu| tray.set_menu(Some(menu)))
                .is_ok()
    });
    state.session.lock().map_err(|_| FAILED)?.tray_available = tray_available;
    if appearance_changed {
        if let Some(quick) = app.get_webview_window(QUICK) {
            let _ = quick.set_always_on_top(preferences.quick_always_on_top);
            let _ = quick.set_title(&text(locale, "quickTitle"));
        }
    }
    if open_on_launch {
        launch_quick(app, false);
    }
    Ok(DesktopStatus {
        active_shortcut,
        shortcut_conflict,
        tray_available,
    })
}

#[tauri::command]
pub(crate) async fn desktop_action(window: WebviewWindow) -> Result<()> {
    require(&window, "main")?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || open_quick(&app, None))
        .await
        .map_err(|_| FAILED)?
}

#[tauri::command]
pub(crate) async fn desktop_startup(window: WebviewWindow, enabled: Option<bool>) -> Result<bool> {
    require(&window, "main")?;
    tauri::async_runtime::spawn_blocking(move || windows::startup(enabled))
        .await
        .map_err(|_| FAILED)?
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum QuickAction {
    Ready,
    Clipboard,
    Close,
    AlwaysOnTop { enabled: bool },
    OpenMain { draft: Box<Draft> },
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Draft {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    profile_name: Option<String>,
    source: String,
    target_language: String,
    #[serde(default)]
    result: Option<Translation>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Translation {
    request_id: String,
    detected_source_language: String,
    target_language: String,
    translation: String,
    warnings: Vec<String>,
    timing: Timing,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Timing {
    total_ms: f64,
}

impl Draft {
    fn valid(&self) -> bool {
        fn bounded(s: &str, max: usize) -> bool {
            s.len() <= max * 4 && s.encode_utf16().count() <= max && !s.contains('\0')
        }
        fn language(s: &str) -> bool {
            !s.is_empty()
                && s.len() <= 20
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        }
        let valid_origin = match self.origin.as_deref() {
            None | Some("byok" | "managed-proxy" | "mock") => self.profile_name.is_none(),
            Some(id) => {
                id.len() == 32
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                    && self.profile_name.as_ref().is_some_and(|s| {
                        bounded(s, 60) && !s.trim().is_empty() && !s.chars().any(char::is_control)
                    })
            }
        };
        valid_origin
            && bounded(&self.source, 10_000)
            && crate::gemini::language(&self.target_language)
            && self.result.as_ref().is_none_or(|r| {
                !self.source.trim().is_empty()
                    && bounded(&r.request_id, 128)
                    && !r.request_id.is_empty()
                    && r.target_language == self.target_language
                    && language(&r.detected_source_language)
                    && bounded(&r.translation, 100_000)
                    && !r.translation.trim().is_empty()
                    && r.warnings.len() <= 100
                    && r.warnings.iter().all(|s| bounded(s, 1000))
                    && r.timing.total_ms.is_finite()
                    && r.timing.total_ms >= 0.
            })
    }
}

#[tauri::command]
pub(crate) async fn quick_request(
    window: WebviewWindow,
    request: QuickAction,
) -> Result<Option<String>> {
    require(&window, QUICK)?;
    let app = window.app_handle();
    let state = app.state::<Desktop>();
    if !matches!(request, QuickAction::Close)
        && !state.session.lock().map_err(|_| FAILED)?.configured
    {
        return Err(FAILED);
    }
    match request {
        QuickAction::Ready => {
            state.session.lock().map_err(|_| FAILED)?.ready = true;
            deliver_clipboard(app)?;
        }
        QuickAction::Clipboard => {
            let sequence = state
                .session
                .lock()
                .map_err(|_| FAILED)?
                .dispatched_clipboard
                .take();
            return tauri::async_runtime::spawn_blocking(move || windows::clipboard(sequence))
                .await
                .map_err(|_| FAILED)?
                .map(Some);
        }
        QuickAction::Close => window.close().map_err(|_| FAILED)?,
        QuickAction::AlwaysOnTop { enabled } => {
            window.set_always_on_top(enabled).map_err(|_| FAILED)?;
            state
                .session
                .lock()
                .map_err(|_| FAILED)?
                .preferences
                .quick_always_on_top = enabled;
        }
        QuickAction::OpenMain { draft } => {
            if !draft.valid() {
                return Err(FAILED);
            }
            let main = app.get_webview_window("main").ok_or(FAILED)?;
            reveal(&main)?;
            app.emit_to("main", "desktop-draft", draft)
                .map_err(|_| FAILED)?;
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn no_background_or_automatic_clipboard_work_by_default() {
        let mut session = Session::default();
        assert!(!session.activate(true));
        session.ready = true;
        assert!(!session.dispatch_clipboard());
        assert!(!session.close_to_tray());
        session.preferences.close_to_tray = true;
        assert!(!session.close_to_tray());
        session.tray_available = true;
        assert!(session.close_to_tray());
        session.activate(false);
        assert!(!session.close_to_tray());
    }

    #[test]
    fn open_on_launch_is_once_only_after_setup() {
        let mut session = Session::default();
        session.preferences.open_quick_on_launch = true;
        assert!(!session.activate(false));
        assert!(session.activate(true));
        assert!(!session.activate(true));
        assert!(!session.activate(false));
        assert!(!session.activate(true));
    }

    #[test]
    fn tray_intent_is_consumed_once_after_ready_and_dropped_on_close() {
        let mut session = Session::default();
        session.activate(true);
        session.pending_clipboard = Some(37);
        assert!(!session.dispatch_clipboard());
        session.ready = true;
        assert!(session.dispatch_clipboard());
        assert!(!session.dispatch_clipboard());
        assert_eq!(session.dispatched_clipboard.take(), Some(37));
        session.pending_clipboard = Some(38);
        session.close_quick();
        session.ready = true;
        assert!(!session.dispatch_clipboard());
        assert!(session.dispatched_clipboard.is_none());
    }

    #[test]
    fn quick_window_permissions_exclude_keys_settings_capture_and_arbitrary_emits() {
        let acl: Value =
            serde_json::from_str(include_str!("../../capabilities/quick.json")).unwrap();
        assert_eq!(acl["windows"], json!([QUICK]));
        assert_eq!(
            acl["permissions"],
            json!([
                "core:event:allow-listen",
                "core:event:allow-unlisten",
                "allow-quick-request",
                "allow-gemini-request",
                "allow-chat-request",
                "allow-history-request"
            ])
        );
        assert!(acl.get("remote").is_none());
        for action in ["startup", "capture", "settings", "exit", "key"] {
            assert!(serde_json::from_value::<QuickAction>(json!({"action":action})).is_err());
        }
        assert!(serde_json::from_value::<Preferences>(json!({"closeToTray":false,"openQuickOnLaunch":false,"quickAlwaysOnTop":false,"quickShortcut":"","path":"x"})).is_err());
    }

    #[test]
    fn quick_transfer_checks_size_and_output_target_before_forwarding() {
        let value = json!({"source":"a","targetLanguage":"vi","result":{
            "requestId":"abc","detectedSourceLanguage":"en","targetLanguage":"vi","translation":"b",
            "timing":{"totalMs":5},"warnings":[]
        }});
        let valid =
            |value: Value| serde_json::from_value::<Draft>(value).is_ok_and(|draft| draft.valid());
        assert!(valid(value.clone()));
        let mut draft = value.clone();
        draft["origin"] = json!("a".repeat(32));
        assert!(!valid(draft.clone()));
        draft["profileName"] = json!("Office");
        assert!(valid(draft.clone()));
        draft["origin"] = json!("mock");
        assert!(!valid(draft));
        let mut draft = value.clone();
        draft["result"]["targetLanguage"] = json!("de");
        assert!(!valid(draft));
        let mut draft = value.clone();
        draft["source"] = json!("😀".repeat(5001));
        assert!(!valid(draft));
        let mut draft = value.clone();
        draft["result"]["translation"] = json!("a".repeat(100_001));
        assert!(!valid(draft));
        let mut draft = value;
        draft["result"]["warnings"] = json!(vec!["x"; 101]);
        assert!(!valid(draft));
        assert!(!valid(json!({"source":"a","targetLanguage":"auto"})));
        assert!(!valid(
            json!({"source":"a","targetLanguage":"vi","path":"x"})
        ));
    }
}
