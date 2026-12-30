#[cfg(any(windows, test))]
mod selection;
#[cfg(windows)]
mod windows;
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
#[cfg(windows)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
const POPUP: &str = "screen-result";
const FAILED: &str = "screenFailed";
#[derive(Default)]
pub struct Screen {
    shortcut: Mutex<String>,
    #[cfg(windows)]
    pub(crate) registration: Mutex<()>,
    selecting: Arc<Mutex<()>>,
}
fn main_only(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() != "main" || !cfg!(windows) {
        Err(FAILED)
    } else {
        Ok(())
    }
}
pub(crate) fn valid_key(value: &str) -> bool {
    value.is_empty()
        || ["Ctrl+Shift+", "Ctrl+Alt+", "Alt+Shift+", "Ctrl+Alt+Shift+"]
            .iter()
            .any(|prefix| {
                value.strip_prefix(prefix).is_some_and(|key| {
                    key.len() == 1
                        && (key.as_bytes()[0].is_ascii_uppercase()
                            || key.as_bytes()[0].is_ascii_digit())
                })
            })
}
#[tauri::command]
pub async fn screen_shortcut(
    window: WebviewWindow,
    state: State<'_, Screen>,
    key: String,
) -> Result<String, &'static str> {
    main_only(&window)?;
    if !valid_key(&key) {
        return Err("screenInvalidKey");
    }
    let mut old = state.shortcut.lock().map_err(|_| FAILED)?;
    if *old == key {
        return Ok(key);
    }
    #[cfg(windows)]
    {
        let _registration = state.registration.lock().map_err(|_| FAILED)?;
        let manager = window.app_handle().global_shortcut();
        // Keep the prior working registration until Windows accepts the new one.
        if !key.is_empty() {
            if manager.is_registered(key.as_str()) {
                return Err("screenConflict");
            }
            manager
                .on_shortcut(key.as_str(), |app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        let _ = app.emit_to("main", "screen-start", ());
                    }
                })
                .map_err(|_| "screenConflict")?;
        }
        if !old.is_empty() && manager.unregister(old.as_str()).is_err() {
            if !key.is_empty() {
                let _ = manager.unregister(key.as_str());
            }
            return Err(FAILED);
        }
    }
    *old = key.clone();
    Ok(key)
}
#[tauri::command]
pub async fn screen_capture(
    window: WebviewWindow,
    state: State<'_, Screen>,
    locale: String,
    hide: bool,
) -> Result<tauri::ipc::Response, &'static str> {
    main_only(&window)?;
    if !matches!(locale.as_str(), "vi" | "en") {
        return Err(FAILED);
    }
    let lock = state.selecting.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.try_lock().map_err(|_| FAILED)?;
        let hide = hide && window.is_visible().map_err(|_| FAILED)?;
        if hide {
            window.hide().map_err(|_| FAILED)?
        }
        // A previous always-on-top result must never be part of a new capture.
        let popup = window.app_handle().get_webview_window(POPUP);
        let hidden_popup = popup.filter(|popup| popup.is_visible().unwrap_or_default());
        if let Some(popup) = &hidden_popup {
            if popup.hide().is_err() {
                if hide {
                    let _ = window.show();
                }
                return Err(FAILED);
            }
        }
        #[cfg(windows)]
        let hidden_quick = window
            .get_webview_window(crate::desktop::QUICK)
            .filter(|win| win.is_visible().unwrap_or_default());
        #[cfg(windows)]
        if let Some(quick) = &hidden_quick {
            if quick.hide().is_err() {
                if hide {
                    let _ = window.show();
                }
                if let Some(popup) = &hidden_popup {
                    let _ = popup.show();
                }
                return Err(FAILED);
            }
        }
        #[cfg(windows)]
        let result = std::thread::Builder::new()
            .spawn(move || windows::capture(&locale))
            .map_err(|_| FAILED)
            .and_then(|thread| thread.join().map_err(|_| FAILED))
            .and_then(|r| r);
        #[cfg(not(windows))]
        let result: Result<Vec<u8>, _> = Err(FAILED);
        if hide {
            let _ = window.show();
            let _ = window.set_focus();
        }
        if let Some(popup) = hidden_popup {
            let _ = popup.show();
        }
        #[cfg(windows)]
        if let Some(quick) = hidden_quick {
            let _ = quick.show();
        }
        result.map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|_| FAILED)?
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Destination {
    Main,
    Popup,
    Dismiss,
}
#[tauri::command]
pub async fn screen_window(
    window: WebviewWindow,
    destination: Destination,
) -> Result<(), &'static str> {
    main_only(&window)?;
    let app = window.app_handle();
    if matches!(destination, Destination::Popup) {
        let popup = if let Some(popup) = app.get_webview_window(POPUP) {
            popup
        } else {
            let popup = WebviewWindowBuilder::new(app, POPUP, WebviewUrl::App("index.html".into()))
                .title("Quick Translate")
                .inner_size(470., 490.)
                .min_inner_size(360., 320.)
                .center()
                .always_on_top(true)
                .disable_drag_drop_handler()
                .build()
                .map_err(|_| "screenPopupFailed")?;
            let handle = app.clone();
            popup.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    let _ = handle.emit_to("main", "screen-action", "closed");
                }
            });
            popup
        };
        popup.unminimize().map_err(|_| FAILED)?;
        popup.show().map_err(|_| FAILED)?;
        popup.set_focus().map_err(|_| FAILED)?;
    } else {
        if let Some(popup) = app.get_webview_window(POPUP) {
            popup.destroy().map_err(|_| FAILED)?;
        }
        if matches!(destination, Destination::Main) {
            window.unminimize().map_err(|_| FAILED)?;
            window.show().map_err(|_| FAILED)?;
            window.set_focus().map_err(|_| FAILED)?;
        }
    }
    Ok(())
}
#[derive(Deserialize, serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Ready,
    Open,
    Close,
    Cancel,
    Retry,
}
#[tauri::command]
pub fn screen_action(window: WebviewWindow, action: Action) -> Result<(), &'static str> {
    if window.label() != POPUP {
        return Err(FAILED);
    }
    window
        .app_handle()
        .emit_to("main", "screen-action", action)
        .map_err(|_| FAILED)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limited_combinations_only() {
        for key in ["Ctrl+Shift+Q", "Ctrl+Alt+7", "Alt+Shift+X", ""] {
            assert!(valid_key(key));
        }
        for key in [
            "Q",
            "Ctrl+Q",
            "Ctrl+Shift+",
            "Ctrl+Shift+Q+R",
            "Ctrl+Alt+é",
            "Alt+F4",
            "Ctrl+Shift+q",
        ] {
            assert!(!valid_key(key));
        }
    }
    #[test]
    fn popup_permissions_are_narrow() {
        let acl: serde_json::Value =
            serde_json::from_str(include_str!("../../capabilities/screen-result.json")).unwrap();
        assert_eq!(acl["windows"], serde_json::json!([POPUP]));
        assert_eq!(
            acl["permissions"],
            serde_json::json!([
                "core:event:allow-listen",
                "core:event:allow-unlisten",
                "allow-screen-action"
            ])
        );
        assert!(acl.get("remote").is_none());
        assert!(serde_json::from_str::<Action>(r#""capture""#).is_err());
    }
}
