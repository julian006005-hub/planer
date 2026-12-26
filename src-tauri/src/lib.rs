mod cevex;
mod google;
mod holidays;
mod onedrive;
mod storage;
mod vpmobil;

use serde::Serialize;
use tauri::Manager;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: &'static str,
    version: &'static str,
    platform: &'static str,
    data_path: String,
}

#[tauri::command]
fn get_app_info(app: tauri::AppHandle) -> Result<AppInfo, String> {
    let data_path = storage::data_file_path(&app)?
        .to_string_lossy()
        .into_owned();

    Ok(AppInfo {
        name: "planer.",
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        data_path,
    })
}

#[tauri::command]
fn load_planer_data(app: tauri::AppHandle) -> Result<Option<String>, String> {
    storage::read_raw(&app)
}

#[tauri::command]
fn save_planer_data(app: tauri::AppHandle, json: String) -> Result<(), String> {
    storage::write_raw(&app, &json)
}

#[tauri::command]
async fn fetch_vpmobil_week(
    schulnummer: String,
    username: String,
    password: String,
    klasse: String,
    hidden_courses: Vec<String>,
) -> Result<vpmobil::VpWeekResult, String> {
    Ok(vpmobil::sync_reference_week(schulnummer, username, password, klasse, hidden_courses).await)
}

#[tauri::command]
async fn sync_cevex_http(
    url: String,
    username: String,
    password: String,
    existing_noten: Vec<cevex::NoteEntry>,
) -> Result<cevex::CevexSyncResult, String> {
    Ok(cevex::sync_http(url, username, password, existing_noten).await)
}

#[tauri::command]
async fn fetch_school_holidays(state_code: String) -> Result<Vec<holidays::HolidayEntry>, String> {
    holidays::fetch_holidays(state_code).await
}

// --- ECHTES ONEDRIVE ---
#[tauri::command]
fn onedrive_status() -> onedrive::OneDriveStatus {
    onedrive::get_status()
}

#[tauri::command]
fn onedrive_list_files(folder_id: String) -> Result<Vec<onedrive::CloudItem>, String> {
    onedrive::list_files(&folder_id)
}

#[tauri::command]
fn onedrive_create_folder(name: String, parent_id: String) -> Result<String, String> {
    onedrive::create_folder(&name, &parent_id)
}

#[tauri::command]
fn onedrive_upload_bytes(filename: String, bytes: Vec<u8>, parent_id: String) -> Result<String, String> {
    onedrive::upload_bytes(&filename, &bytes, &parent_id)
}

#[tauri::command]
fn onedrive_delete_item(item_id: String) -> Result<String, String> {
    onedrive::delete_item(&item_id)
}

#[tauri::command]
fn open_external(target: String) -> Result<(), String> {
    onedrive::open_path_or_url(&target)
}

// --- ECHTES GOOGLE OAUTH2 & DRIVE ---
#[tauri::command]
fn google_status(app: tauri::AppHandle) -> google::GoogleStatus {
    google::get_status(&app)
}

#[tauri::command]
fn google_save_credentials(app: tauri::AppHandle, json: String) -> Result<google::GoogleStatus, String> {
    google::save_credentials_json(&app, &json)
}

#[tauri::command]
async fn google_login(
    app: tauri::AppHandle,
    login_hint: Option<String>,
) -> Result<google::GoogleStatus, String> {
    google::login_interactive(&app, login_hint).await
}

#[tauri::command]
fn google_disconnect(app: tauri::AppHandle) -> Result<(), String> {
    google::disconnect(&app)
}

#[tauri::command]
async fn google_drive_list(app: tauri::AppHandle, folder_id: String) -> Result<Vec<onedrive::CloudItem>, String> {
    google::list_drive_files(&app, &folder_id).await
}

#[tauri::command]
async fn google_drive_create_folder(
    app: tauri::AppHandle,
    name: String,
    parent_id: String,
) -> Result<String, String> {
    google::create_drive_folder(&app, &name, &parent_id).await
}

#[tauri::command]
async fn google_drive_upload_bytes(
    app: tauri::AppHandle,
    filename: String,
    bytes: Vec<u8>,
    mime_type: String,
    parent_id: String,
) -> Result<String, String> {
    google::upload_drive_bytes(&app, &filename, bytes, &mime_type, &parent_id).await
}

#[tauri::command]
async fn google_drive_delete(app: tauri::AppHandle, file_id: String) -> Result<String, String> {
    google::delete_drive_item(&app, &file_id).await
}

#[tauri::command]
async fn google_cloud_sync_pull(app: tauri::AppHandle) -> Result<Option<String>, String> {
    google::cloud_sync_pull(&app).await
}

#[tauri::command]
async fn google_cloud_sync_push(app: tauri::AppHandle, json: String) -> Result<String, String> {
    google::cloud_sync_push(&app, json).await
}

#[tauri::command]
async fn google_sync_calendar(
    app: tauri::AppHandle,
    standard_plan: std::collections::BTreeMap<String, Vec<vpmobil::StandardPlanSlot>>,
    live_days: std::collections::BTreeMap<String, Vec<vpmobil::StandardPlanSlot>>,
    hidden_courses: Vec<String>,
    holidays: Vec<holidays::HolidayEntry>,
    termine: Vec<google::CalendarTermin>,
    only_dates: Option<Vec<String>>,
    google_colors: Option<std::collections::HashMap<String, String>>,
) -> Result<google::CalendarSyncResult, String> {
    google::sync_calendar_categories(
        &app,
        standard_plan,
        live_days,
        hidden_courses,
        holidays,
        termine,
        only_dates,
        google_colors.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
async fn google_pull_calendar(
    app: tauri::AppHandle,
    termine: Vec<google::CalendarTermin>,
) -> Result<google::CalendarPullResult, String> {
    google::pull_calendar_changes(&app, termine).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RemoteUpdateInfo {
    version: String,
    notes: String,
    android_url: String,
}

#[tauri::command]
async fn check_remote_update() -> Result<RemoteUpdateInfo, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("planer-updater/1.0")
        .build()
        .map_err(|e| format!("HTTP-Client-Fehler: {e}"))?;

    let resp = client
        .get("https://github.com/julian006005-hub/planer/releases/latest/download/latest.json")
        .send()
        .await
        .map_err(|e| format!("Update-Server nicht erreichbar: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Antwort nicht lesbar: {e}"))?;
    let text = String::from_utf8_lossy(&bytes);
    let clean = text.trim_start_matches('\u{feff}');
    let json: serde_json::Value =
        serde_json::from_str(clean).map_err(|e| format!("Ungültiges latest.json: {e}"))?;

    let version = json["version"]
        .as_str()
        .ok_or_else(|| "Keine Versionsnummer in latest.json gefunden.".to_string())?
        .to_string();
    let notes = json["notes"].as_str().unwrap_or("").to_string();

    Ok(RemoteUpdateInfo {
        version,
        notes,
        android_url:
            "https://github.com/julian006005-hub/planer/releases/latest/download/planer-android.apk"
                .to_string(),
    })
}

#[tauri::command]
fn open_url_native(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| format!("Konnte Link nicht öffnen: {e}"))
}

#[tauri::command]
async fn download_android_update(app: tauri::AppHandle, url: String) -> Result<String, String> {
    use std::io::Write;
    use tauri::Emitter;

    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Cache-Verzeichnis nicht verfügbar: {e}"))?;
    std::fs::create_dir_all(&cache_dir)
        .map_err(|e| format!("Cache-Ordner konnte nicht erstellt werden: {e}"))?;

    let target_path = cache_dir.join("planer-update.apk");
    let part_path = cache_dir.join("planer-update.apk.part");
    let _ = std::fs::remove_file(&part_path);
    let _ = std::fs::remove_file(&target_path);

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(180))
        .user_agent("planer-updater/1.0")
        .build()
        .map_err(|e| format!("HTTP-Client-Fehler: {e}"))?;

    let mut resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Download fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download-Fehler HTTP {}", resp.status().as_u16()));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 255;

    let mut file = std::fs::File::create(&part_path)
        .map_err(|e| format!("APK-Datei konnte nicht angelegt werden: {e}"))?;

    let _ = app.emit("android-update-progress", 0u8);

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Download unterbrochen: {e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("Schreibfehler beim Speichern: {e}"))?;
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = ((downloaded.saturating_mul(100)) / total).min(99) as u8;
            if pct != last_pct {
                last_pct = pct;
                let _ = app.emit("android-update-progress", pct);
            }
        }
    }

    file.flush()
        .map_err(|e| format!("APK konnte nicht finalisiert werden: {e}"))?;
    file.sync_all()
        .map_err(|e| format!("APK konnte nicht auf Speicher gesichert werden: {e}"))?;
    drop(file);

    if downloaded < 1024 * 1024 || (total > 0 && downloaded != total) {
        let _ = std::fs::remove_file(&part_path);
        return Err("Download war unvollständig – bitte erneut versuchen.".to_string());
    }

    std::fs::rename(&part_path, &target_path)
        .map_err(|e| format!("APK konnte nicht umbenannt werden: {e}"))?;

    let _ = app.emit("android-update-progress", 100u8);
    Ok(target_path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .setup(|app| {
            if let Ok(dir) = app.path().app_data_dir() {
                let _ = std::fs::create_dir_all(dir);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            load_planer_data,
            save_planer_data,
            fetch_vpmobil_week,
            sync_cevex_http,
            fetch_school_holidays,
            onedrive_status,
            onedrive_list_files,
            onedrive_create_folder,
            onedrive_upload_bytes,
            onedrive_delete_item,
            open_external,
            google_status,
            google_save_credentials,
            google_login,
            google_disconnect,
            google_drive_list,
            google_drive_create_folder,
            google_drive_upload_bytes,
            google_drive_delete,
            google_cloud_sync_pull,
            google_cloud_sync_push,
            google_sync_calendar,
            google_pull_calendar,
            check_remote_update,
            open_url_native,
            download_android_update
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von planer.");
}
