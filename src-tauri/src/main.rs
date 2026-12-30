#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod chat;
mod credentials;
#[cfg(windows)]
mod desktop;
#[cfg(windows)]
mod files;
mod gemini;
#[cfg(windows)]
mod history;
mod retry_after;
mod screen;

fn desktop_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(history::History::default())
        .manage(chat::WindowTasks::default())
        .manage(desktop::Desktop::default())
        .manage(gemini::QuickJobs::default())
        .setup(|app| {
            // Tray failures fall back to a normal close and remain visible in settings.
            let _ = desktop::setup(app.handle());
            Ok(())
        })
        .on_window_event(desktop::window_event)
        .invoke_handler(tauri::generate_handler![
            credentials::gemini_key,
            gemini::gemini_request,
            screen::screen_shortcut,
            screen::screen_capture,
            screen::screen_window,
            screen::screen_action,
            desktop::desktop_sync,
            desktop::desktop_action,
            desktop::desktop_startup,
            desktop::quick_request,
            chat::chat_request,
            history::history_request,
            files::file_request
        ]);
    #[cfg(not(windows))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        credentials::gemini_key,
        gemini::gemini_request,
        screen::screen_shortcut,
        screen::screen_capture,
        screen::screen_window,
        screen::screen_action
    ]);
    builder
        .manage(screen::Screen::default())
        .on_window_event(|window, event| {
            use tauri::Manager;
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(popup) = window.get_webview_window("screen-result") {
                    let _ = popup.destroy();
                }
            }
        })
        .manage(gemini::Jobs::default())
        .run(desktop_context())
        .expect("error while running Quick Translate");
}

#[cfg(test)]
mod tests {
    use super::desktop_context;
    use serde_json::{json, Value};

    #[test]
    fn desktop_version_matches_frontend_and_crate() {
        let context = desktop_context();
        let package: Value = serde_json::from_str(include_str!("../../package.json")).unwrap();
        let version = env!("CARGO_PKG_VERSION");
        assert_eq!(package["version"], version);
        assert_eq!(context.config().version.as_deref(), Some(version));
        assert_eq!(context.package_info().version.to_string(), version);
    }

    #[test]
    fn locked_frontend_workspace_matches_the_desktop_build() {
        let lock: Value = serde_json::from_str(include_str!("../../package-lock.json")).unwrap();
        let version = env!("CARGO_PKG_VERSION");
        assert_eq!(lock["version"], version);
        assert_eq!(lock["packages"][""]["version"], version);
    }

    #[test]
    fn windows_candidate_keeps_upgrade_identity_and_bundles_license_notices() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let bundle = &config["bundle"];
        assert_eq!(bundle["active"], true);
        assert_eq!(bundle["targets"], json!(["msi"]));
        assert_eq!(bundle["windows"]["allowDowngrades"], false);
        assert_eq!(bundle["windows"]["wix"]["version"], "0.99.1");
        assert_eq!(
            bundle["windows"]["wix"]["upgradeCode"],
            "d08dc027-bae2-5070-8f02-8ca34030493e"
        );
        assert_eq!(bundle["resources"]["../LICENSE"], "LICENSE.txt");
        assert_eq!(
            bundle["resources"]["../public/ocr/NOTICE.txt"],
            "ocr/NOTICE.txt"
        );
    }

    #[test]
    fn main_window_keeps_the_existing_webview_profile_and_origin() {
        let context = desktop_context();
        let config = context.config();
        assert_eq!(config.identifier, "com.quicktranslate.desktop");
        assert_eq!(config.app.windows.len(), 1);
        let main = &config.app.windows[0];
        assert!(main.create);
        assert_eq!(main.label, "main");
        assert_eq!(main.title, "Quick Translate");
        // The preview uses HTML drag-and-drop, not Tauri's native path events.
        assert!(!main.drag_drop_enabled);
        assert!(matches!(main.url, tauri::WebviewUrl::App(_)));
        assert!(!main.incognito);
        assert!(!main.use_https_scheme);
        assert!(main.data_directory.is_none());
        assert!(context.default_window_icon().is_some());
    }

    #[test]
    fn packaged_view_limits_connections_to_local_assets_proxy_and_key_ipc() {
        let context = desktop_context();
        let policy = context
            .config()
            .app
            .security
            .csp
            .as_ref()
            .unwrap()
            .to_string();
        for (name, sources) in [
            ("default-src", "'self'"),
            ("font-src", "'self'"),
            ("style-src", "'self' 'unsafe-inline'"),
            ("script-src", "'self' 'wasm-unsafe-eval'"),
            ("worker-src", "'self'"),
            (
                "connect-src",
                "'self' http://127.0.0.1:8787 http://ipc.localhost/gemini_key http://ipc.localhost/gemini_request http://ipc.localhost/screen_shortcut http://ipc.localhost/screen_capture http://ipc.localhost/screen_window http://ipc.localhost/screen_action http://ipc.localhost/desktop_sync http://ipc.localhost/desktop_action http://ipc.localhost/desktop_startup http://ipc.localhost/quick_request http://ipc.localhost/chat_request http://ipc.localhost/history_request http://ipc.localhost/file_request",
            ),
        ] {
            let directive = policy
                .split(';')
                .map(str::trim)
                .find_map(|entry| entry.strip_prefix(name))
                .unwrap_or_else(|| panic!("missing {name}"));
            assert_eq!(directive.trim(), sources, "unexpected {name} policy");
        }
    }

    #[test]
    fn only_the_local_main_window_can_request_key_management() {
        let capability: Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert_eq!(capability["windows"], json!(["main"]));
        assert_eq!(
            capability["permissions"],
            json!([
                "core:default",
                "allow-gemini-key",
                "allow-gemini-request",
                "allow-screen-controls",
                "allow-desktop-controls",
                "allow-chat-request",
                "allow-history-request",
                "allow-file-request"
            ])
        );
        assert!(capability.get("remote").is_none());
        let permissions = include_str!("../permissions/gemini-key.toml");
        assert!(permissions.contains(r#"commands.allow = ["gemini_key"]"#));
        let direct = include_str!("../permissions/gemini-request.toml");
        assert!(direct.contains(r#"commands.allow = ["gemini_request"]"#));
    }
}
