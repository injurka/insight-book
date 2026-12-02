use std::fs;
use std::path::PathBuf;
use tauri::Manager;

#[cfg(any(target_os = "android", test))]
const ALLOWED_GITHUB_APK_PREFIX: &str = "/injurka/insight-book/releases/download/";
#[cfg(target_os = "android")]
const MAX_APK_SIZE_BYTES: u64 = 250 * 1024 * 1024; // 250 MiB
#[cfg(target_os = "android")]
const FIXED_APK_FILENAME: &str = "update.apk";
#[cfg(target_os = "android")]
const FIXED_APK_PART_FILENAME: &str = "update.apk.part";

#[cfg(any(target_os = "android", test))]
fn is_allowed_apk_host(host: &str) -> bool {
    matches!(
        host.to_ascii_lowercase().as_str(),
        "github.com" | "objects.githubusercontent.com" | "release-assets.githubusercontent.com"
    )
}

#[cfg(any(target_os = "android", test))]
fn has_path_traversal(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    path.split('/').any(|seg| seg == "..")
        || lower.contains("%2e%2e")
        || lower.contains('\\')
        || path.contains('\0')
}

#[cfg(any(target_os = "android", test))]
fn validate_apk_download_url(raw_url: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw_url.trim())
        .map_err(|e| format!("Invalid update URL: {e}"))?;

    if parsed.scheme() != "https" {
        return Err("Update URL must use HTTPS".to_string());
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Update URL must not contain embedded credentials".to_string());
    }

    if parsed.port().is_some() {
        return Err("Update URL must use the default HTTPS port".to_string());
    }

    let host = parsed
        .host_str()
        .ok_or_else(|| "Update URL is missing a host".to_string())?;

    if !is_allowed_apk_host(host) {
        return Err(format!("Update host '{host}' is not in the allowlist"));
    }

    let path = parsed.path();
    if has_path_traversal(path) {
        return Err("Update URL path contains forbidden traversal sequences".to_string());
    }

    if host.eq_ignore_ascii_case("github.com") {
        if !path.starts_with(ALLOWED_GITHUB_APK_PREFIX) {
            return Err("GitHub update URL must point to injurka/insight-book releases".to_string());
        }
        if !path.to_ascii_lowercase().ends_with(".apk") {
            return Err("GitHub update asset must be an .apk file".to_string());
        }
    }

    Ok(parsed)
}

#[cfg(any(target_os = "android", test))]
fn normalize_expected_sha256(raw: Option<String>) -> Result<Option<String>, String> {
    let Some(value) = raw else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }

    let stripped = trimmed
        .strip_prefix("sha256:")
        .or_else(|| trimmed.strip_prefix("SHA256:"))
        .unwrap_or(trimmed)
        .trim()
        .to_ascii_lowercase();

    if stripped.len() != 64 || !stripped.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid expected SHA-256 digest format".to_string());
    }

    Ok(Some(stripped))
}

#[cfg(any(target_os = "android", test))]
fn has_zip_magic(bytes: &[u8]) -> bool {
    bytes.len() >= 4 && &bytes[..4] == b"PK\x03\x04"
}

#[cfg(target_os = "android")]
fn resolve_fixed_apk_paths(app: &tauri::AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Failed to resolve app cache directory: {e}"))?;
    let updates_dir = cache_dir.join("updates");
    fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Failed to create updates directory: {e}"))?;
    Ok((
        updates_dir.join(FIXED_APK_PART_FILENAME),
        updates_dir.join(FIXED_APK_FILENAME),
    ))
}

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

#[cfg(target_os = "android")]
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
    expected_sha256: Option<String>,
) -> Result<String, String> {
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, url, expected_sha256);
        Err("In-app APK updates are only supported on Android; use the Desktop updater instead."
            .to_string())
    }

    #[cfg(target_os = "android")]
    {
        use futures_util::StreamExt;
        use sha2::{Digest, Sha256};
        use std::io::Write;
        use tauri::Emitter;

        let validated_url = validate_apk_download_url(&url)?;
        let expected_digest = normalize_expected_sha256(expected_sha256)?;
        let (part_path, dest_path) = resolve_fixed_apk_paths(&app)?;

        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 {
                return attempt.error("Too many redirects while downloading APK");
            }
            let next_url = attempt.url();
            let host = next_url.host_str().unwrap_or("");
            if next_url.scheme() != "https"
                || !is_allowed_apk_host(host)
                || !next_url.username().is_empty()
                || next_url.password().is_some()
                || next_url.port().is_some()
                || has_path_traversal(next_url.path())
            {
                return attempt.error("Blocked redirect to untrusted update host");
            }
            attempt.follow()
        });

        let client = reqwest::Client::builder()
            .redirect(redirect_policy)
            .build()
            .map_err(|e| format!("HTTP client error: {e}"))?;

        let response = client
            .get(validated_url)
            .header(reqwest::header::USER_AGENT, "InsightBook-App")
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?
            .error_for_status()
            .map_err(|e| format!("Status error: {e}"))?;

        let total_size = response.content_length();
        if let Some(total) = total_size {
            if total > MAX_APK_SIZE_BYTES {
                return Err(format!("APK exceeds maximum allowed size ({MAX_APK_SIZE_BYTES} bytes)"));
            }
        }

        let _ = fs::remove_file(&part_path);
        let mut file = fs::File::create(&part_path).map_err(|e| e.to_string())?;
        let mut stream = response.bytes_stream();
        let mut hasher = Sha256::new();
        let mut magic_buf = Vec::with_capacity(4);
        let mut downloaded: u64 = 0;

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
            let chunk = match chunk_result {
                Ok(c) => c,
                Err(e) => {
                    let _ = fs::remove_file(&part_path);
                    return Err(format!("Error downloading chunk: {e}"));
                }
            };

            downloaded = downloaded.saturating_add(chunk.len() as u64);
            if downloaded > MAX_APK_SIZE_BYTES {
                let _ = fs::remove_file(&part_path);
                return Err(format!("APK exceeded maximum allowed size ({MAX_APK_SIZE_BYTES} bytes)"));
            }

            if magic_buf.len() < 4 {
                let needed = 4 - magic_buf.len();
                let take = needed.min(chunk.len());
                magic_buf.extend_from_slice(&chunk[..take]);
            }

            hasher.update(&chunk);
            if let Err(e) = file.write_all(&chunk) {
                let _ = fs::remove_file(&part_path);
                return Err(e.to_string());
            }

            let percentage = match total_size {
                Some(total) if total > 0 => ((downloaded as f64 / total as f64) * 100.0) as f32,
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

        if let Err(e) = file.flush() {
            let _ = fs::remove_file(&part_path);
            return Err(e.to_string());
        }
        drop(file);

        if !has_zip_magic(&magic_buf) {
            let _ = fs::remove_file(&part_path);
            return Err("Downloaded file is not a valid APK archive".to_string());
        }

        let actual_digest = hex::encode(hasher.finalize());
        if let Some(expected) = expected_digest {
            if actual_digest != expected {
                let _ = fs::remove_file(&part_path);
                return Err(format!(
                    "APK SHA-256 verification failed (expected {expected}, got {actual_digest})"
                ));
            }
        }

        if let Err(e) = fs::rename(&part_path, &dest_path) {
            let _ = fs::remove_file(&part_path);
            return Err(format!("Failed to finalize APK file: {e}"));
        }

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
}

#[tauri::command]
async fn open_downloaded_apk(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_apk_installer::{ApkInstallerExt, InstallApkPayload};

        let (_part_path, dest_path) = resolve_fixed_apk_paths(&app)?;
        if !dest_path.is_file() {
            return Err("No verified APK update is ready to install".to_string());
        }

        app.apk_installer()
            .install_apk(InstallApkPayload {
                path: dest_path.display().to_string(),
            })
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("APK installation is only supported on Android.".to_string())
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

#[cfg(not(target_os = "android"))]
const KEYRING_SERVICE: &str = "ru.insightbook.app";
const KEYRING_REFRESH_ACCOUNT: &str = "refresh_token";

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn fallback_secret_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Could not resolve app local data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create app data dir: {e}"))?;
    Ok(dir.join(".auth_refresh_secret"))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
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

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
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

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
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

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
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
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_apk_installer::init());

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    builder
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_official_github_apk_urls() {
        let valid = "https://github.com/injurka/insight-book/releases/download/v3.41.5/insight-book-v3.41.5.apk";
        assert!(validate_apk_download_url(valid).is_ok());

        let redirect_cdn = "https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345/release.apk?X-Amz-Signature=abc";
        assert!(validate_apk_download_url(redirect_cdn).is_ok());
    }

    #[test]
    fn rejects_untrusted_or_insecure_apk_urls() {
        assert!(validate_apk_download_url("http://github.com/injurka/insight-book/releases/download/v1/app.apk").is_err());
        assert!(validate_apk_download_url("https://evil.example.com/update.apk").is_err());
        assert!(validate_apk_download_url("https://github.com/other-user/insight-book/releases/download/v1/app.apk").is_err());
        assert!(validate_apk_download_url("https://github.com/injurka/insight-book/releases/download/v1/payload.exe").is_err());
        assert!(validate_apk_download_url("https://github.com/injurka/insight-book/releases/download/v1/../../evil.apk").is_err());
        assert!(validate_apk_download_url("https://user:pass@github.com/injurka/insight-book/releases/download/v1/app.apk").is_err());
        assert!(validate_apk_download_url("https://github.com:8443/injurka/insight-book/releases/download/v1/app.apk").is_err());
    }

    #[test]
    fn validates_expected_sha256_digests() {
        let valid_hex = "a".repeat(64);
        assert_eq!(normalize_expected_sha256(None).unwrap(), None);
        assert_eq!(normalize_expected_sha256(Some("  ".into())).unwrap(), None);
        assert_eq!(
            normalize_expected_sha256(Some(format!("sha256:{}", valid_hex.to_uppercase()))).unwrap(),
            Some(valid_hex.clone())
        );
        assert!(normalize_expected_sha256(Some("not-hex".into())).is_err());
        assert!(normalize_expected_sha256(Some("a".repeat(63))).is_err());
    }

    #[test]
    fn verifies_apk_zip_magic_bytes() {
        assert!(has_zip_magic(b"PK\x03\x04rest"));
        assert!(!has_zip_magic(b"MZ\x90\x00"));
        assert!(!has_zip_magic(b"PK"));
    }
}
