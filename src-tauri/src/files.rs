use serde::Deserialize;
use serde_json::{json, Value};
use tauri::WebviewWindow;
use windows_sys::Win32::UI::Controls::Dialogs::{
    CommDlgExtendedError, GetSaveFileNameW, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT,
    OFN_PATHMUSTEXIST, OPENFILENAMEW,
};
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Save {
    action: String,
    content: String,
    extension: String,
    locale: String,
}
fn parse(value: Value) -> Result<Save, &'static str> {
    let save: Save = serde_json::from_value(value).map_err(|_| "fileInvalid")?;
    if save.action != "save"
        || !["txt", "md", "srt", "vtt", "json", "csv"].contains(&save.extension.as_str())
        || !["vi", "en"].contains(&save.locale.as_str())
        || save.content.len() > 16 * 1024 * 1024
    {
        return Err("fileInvalid");
    }
    Ok(save)
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
#[tauri::command]
pub async fn file_request(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("fileInvalid".into());
    }
    let tauri::ipc::InvokeBody::Json(value) = request.body() else {
        return Err("fileInvalid".into());
    };
    if !value.as_object().is_some_and(|o| o.len() == 4)
        || !value
            .get("content")
            .and_then(Value::as_str)
            .is_some_and(|s| s.len() <= 16 * 1024 * 1024)
    {
        return Err("fileInvalid".into());
    }
    let save = parse(value.clone()).map_err(str::to_string)?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let owner = window.clone();
    let content = save.content;
    window
        .run_on_main_thread(move || {
            let result = (|| -> Result<Option<std::path::PathBuf>, &'static str> {
                let hwnd = owner.hwnd().map_err(|_| "fileInvalid")?.0;
                let mut file = [0u16; 32768];
                let name = wide(&format!("Quick-Translate-translated.{}", save.extension));
                file[..name.len()].copy_from_slice(&name);
                let title = wide(if save.locale == "vi" {
                    "Xuất thành tệp mới"
                } else {
                    "Export as a new file"
                });
                let filter = wide(&format!(
                    "{}\0*.{}\0\0",
                    save.extension.to_uppercase(),
                    save.extension
                ));
                let ext = wide(&save.extension);
                let mut dialog = OPENFILENAMEW {
                    lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
                    hwndOwner: hwnd,
                    lpstrFilter: filter.as_ptr(),
                    lpstrFile: file.as_mut_ptr(),
                    nMaxFile: file.len() as u32,
                    lpstrTitle: title.as_ptr(),
                    lpstrDefExt: ext.as_ptr(),
                    Flags: OFN_NOCHANGEDIR | OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST,
                    ..Default::default()
                };
                if unsafe { GetSaveFileNameW(&mut dialog) } == 0 {
                    return if unsafe { CommDlgExtendedError() } == 0 {
                        Ok(None)
                    } else {
                        Err("fileInvalid")
                    };
                }
                let end = file.iter().position(|c| *c == 0).ok_or("fileInvalid")?;
                let path = std::path::PathBuf::from(
                    String::from_utf16(&file[..end]).map_err(|_| "fileInvalid")?,
                );
                if !path
                    .extension()
                    .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(&save.extension))
                {
                    return Err("fileInvalid");
                }
                Ok(Some(path))
            })();
            let _ = tx.send(result.map_err(str::to_string));
        })
        .map_err(|_| "fileSaveError".to_string())?;
    let path = rx.await.map_err(|_| "fileSaveError".to_string())??;
    let Some(path) = path else {
        return Ok(json!({"saved":false}));
    };
    tauri::async_runtime::spawn_blocking(move || std::fs::write(path, content.as_bytes()))
        .await
        .map_err(|_| "fileSaveError".to_string())?
        .map_err(|_| "fileSaveError".to_string())?;
    Ok(json!({"saved":true}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validation_is_exact_and_limits_export_formats() {
        let good = json!({"action":"save","content":"Tiếng Việt","extension":"srt","locale":"vi"});
        assert!(parse(good.clone()).is_ok());
        for (key, value) in [
            ("path", json!("C:/secret")),
            ("extension", json!("exe")),
            ("locale", json!("other")),
            ("action", json!("read")),
        ] {
            let mut bad = good.clone();
            bad[key] = value;
            assert!(parse(bad).is_err());
        }
        assert!(parse(json!({"action":"save","content":"x".repeat(16*1024*1024+1),"extension":"txt","locale":"en"})).is_err());
    }
}
