use std::fs;
use tauri::Manager;

#[tauri::command]
fn is_hyprland() -> bool {
    std::env::var("HYPRLAND_INSTANCE_SIGNATURE").is_ok()
        || std::env::var("XDG_CURRENT_DESKTOP")
            .map(|v| v.to_lowercase().contains("hyprland"))
            .unwrap_or(false)
}

#[tauri::command]
fn request_sync_notification_permission(app: tauri::AppHandle) -> std::result::Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::ApkInstallerExt;

        app.apk_installer()
            .request_sync_notification_permission()
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(false)
    }
}

#[tauri::command]
fn start_sync_progress_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
    progress: i32,
) -> std::result::Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, SyncProgressNotificationPayload};

        app.apk_installer()
            .start_sync_progress_notification(SyncProgressNotificationPayload {
                title,
                body,
                progress,
            })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, title, body, progress);
        Ok(())
    }
}

#[tauri::command]
fn update_sync_progress_notification(
    app: tauri::AppHandle,
    title: String,
    body: String,
    progress: i32,
) -> std::result::Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, SyncProgressNotificationPayload};

        app.apk_installer()
            .update_sync_progress_notification(SyncProgressNotificationPayload {
                title,
                body,
                progress,
            })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, title, body, progress);
        Ok(())
    }
}

#[tauri::command]
fn stop_sync_progress_notification(
    app: tauri::AppHandle,
) -> std::result::Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::ApkInstallerExt;

        app.apk_installer()
            .stop_sync_progress_notification()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(())
    }
}

#[derive(Clone, serde::Serialize)]
struct DownloadProgressPayload {
    downloaded: u64,
    total: Option<u64>,
    percentage: f32,
    done: bool,
    path: Option<String>,
}

#[tauri::command]
async fn download_app_update(
    app: tauri::AppHandle,
    url: String,
    filename: Option<String>,
) -> Result<String, String> {
    use futures_util::StreamExt;
    use std::io::Write;
    use tauri::Emitter;

    let target_dir = app
        .path()
        .app_cache_dir()
        .or_else(|_| app.path().app_local_data_dir())
        .map_err(|e| e.to_string())?;

    let updates_dir = target_dir.join("updates");
    fs::create_dir_all(&updates_dir).map_err(|e| e.to_string())?;

    let file_name = filename.unwrap_or_else(|| "update.apk".to_string());
    let dest_path = updates_dir.join(&file_name);

    let client = reqwest::Client::new();
    let response = client
        .get(&url)
        .header(reqwest::header::USER_AGENT, "InsightBook-App")
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Status error: {e}"))?;

    let total_size = response.content_length();
    let mut downloaded: u64 = 0;

    let mut file = fs::File::create(&dest_path).map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();

    let _ = app.emit(
        "app-update://progress",
        DownloadProgressPayload {
            downloaded: 0,
            total: total_size,
            percentage: 0.0,
            done: false,
            path: None,
        },
    );

    while let Some(chunk_result) = stream.next().await {
        let chunk = chunk_result.map_err(|e| format!("Error downloading chunk: {e}"))?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;

        let percentage = match total_size {
            Some(total) if total > 0 => {
                ((downloaded as f64 / total as f64) * 100.0) as f32
            }
            _ => 0.0,
        };

        let _ = app.emit(
            "app-update://progress",
            DownloadProgressPayload {
                downloaded,
                total: total_size,
                percentage,
                done: false,
                path: None,
            },
        );
    }

    file.flush().map_err(|e| e.to_string())?;

    let final_path = dest_path.display().to_string();

    let _ = app.emit(
        "app-update://progress",
        DownloadProgressPayload {
            downloaded,
            total: total_size,
            percentage: 100.0,
            done: true,
            path: Some(final_path.clone()),
        },
    );

    Ok(final_path)
}

#[tauri::command]
async fn open_downloaded_apk(app: tauri::AppHandle, path: String) -> Result<(), String> {
    #[cfg(mobile)]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, InstallApkPayload};
        app.apk_installer()
            .install_apk(InstallApkPayload { path })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(desktop)]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_path(path, None::<&str>)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn set_system_bars_theme(app: tauri::AppHandle, dark: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, SystemBarsPayload};
        app.apk_installer()
            .set_system_bars_theme(SystemBarsPayload { dark })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, dark);
        Ok(())
    }
}

#[tauri::command]
fn set_immersive_mode(app: tauri::AppHandle, enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, ImmersivePayload};
        app.apk_installer()
            .set_immersive_mode(ImmersivePayload { enabled })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, enabled);
        Ok(())
    }
}

#[tauri::command]
fn set_screen_orientation(app: tauri::AppHandle, mode: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, OrientationPayload};
        app.apk_installer()
            .set_screen_orientation(OrientationPayload { mode })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, mode);
        Ok(())
    }
}

const KEYRING_SERVICE: &str = "ru.insightbook.app";
const KEYRING_REFRESH_ACCOUNT: &str = "refresh_token";

#[cfg(not(target_os = "android"))]
fn fallback_secret_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve app local data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create app data dir: {e}"))?;
    Ok(dir.join(".auth_refresh_secret"))
}

#[cfg(not(target_os = "android"))]
fn write_restricted_file(path: &std::path::Path, content: &str) -> Result<(), String> {
    fs::write(path, content).map_err(|e| format!("Failed writing fallback secret: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[tauri::command]
fn auth_store_refresh_token(app: tauri::AppHandle, token: String) -> Result<(), String> {
    if token.trim().is_empty() {
        return Err("Refresh token cannot be empty".to_string());
    }

    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, SecureSecretWritePayload};
        app.apk_installer()
            .store_secure_secret(SecureSecretWritePayload {
                key: KEYRING_REFRESH_ACCOUNT.to_string(),
                value: token,
            })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        match keyring::Entry::new(KEYRING_SERVICE, KEYRING_REFRESH_ACCOUNT)
            .and_then(|entry| entry.set_password(&token))
        {
            Ok(()) => {
                if let Ok(path) = fallback_secret_path(&app) {
                    let _ = fs::remove_file(path);
                }
                Ok(())
            }
            Err(err) => {
                log::warn!("OS keyring unavailable ({err}); storing refresh token in 0600 app-private fallback");
                let path = fallback_secret_path(&app)?;
                write_restricted_file(&path, &token)
            }
        }
    }
}

#[tauri::command]
fn auth_load_refresh_token(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, SecureSecretKeyPayload};
        app.apk_installer()
            .load_secure_secret(SecureSecretKeyPayload {
                key: KEYRING_REFRESH_ACCOUNT.to_string(),
            })
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        match keyring::Entry::new(KEYRING_SERVICE, KEYRING_REFRESH_ACCOUNT)
            .and_then(|entry| entry.get_password())
        {
            Ok(secret) if !secret.trim().is_empty() => Ok(Some(secret)),
            Ok(_) => Ok(None),
            Err(keyring::Error::NoEntry) => {
                if let Ok(path) = fallback_secret_path(&app) {
                    if let Ok(content) = fs::read_to_string(path) {
                        let trimmed = content.trim().to_string();
                        if !trimmed.is_empty() {
                            return Ok(Some(trimmed));
                        }
                    }
                }
                Ok(None)
            }
            Err(err) => {
                log::warn!("OS keyring read failed ({err}); checking app-private fallback");
                if let Ok(path) = fallback_secret_path(&app) {
                    if let Ok(content) = fs::read_to_string(path) {
                        let trimmed = content.trim().to_string();
                        if !trimmed.is_empty() {
                            return Ok(Some(trimmed));
                        }
                    }
                }
                Ok(None)
            }
        }
    }
}

#[tauri::command]
fn auth_clear_refresh_token(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, SecureSecretKeyPayload};
        app.apk_installer()
            .clear_secure_secret(SecureSecretKeyPayload {
                key: KEYRING_REFRESH_ACCOUNT.to_string(),
            })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_REFRESH_ACCOUNT) {
            let _ = entry.delete_credential();
        }
        if let Ok(path) = fallback_secret_path(&app) {
            let _ = fs::remove_file(path);
        }
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_apk_installer::init())
        .invoke_handler(tauri::generate_handler![
            is_hyprland,
            request_sync_notification_permission,
            start_sync_progress_notification,
            update_sync_progress_notification,
            stop_sync_progress_notification,
            download_app_update,
            open_downloaded_apk,
            set_system_bars_theme,
            set_immersive_mode,
            set_screen_orientation,
            auth_store_refresh_token,
            auth_load_refresh_token,
            auth_clear_refresh_token
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
