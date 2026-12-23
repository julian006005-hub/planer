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
async fn google_sync_calendar(
    app: tauri::AppHandle,
    standard_plan: std::collections::BTreeMap<String, Vec<vpmobil::StandardPlanSlot>>,
    live_days: std::collections::BTreeMap<String, Vec<vpmobil::StandardPlanSlot>>,
    hidden_courses: Vec<String>,
    holidays: Vec<holidays::HolidayEntry>,
    termine: Vec<google::CalendarTermin>,
    only_dates: Option<Vec<String>>,
) -> Result<google::CalendarSyncResult, String> {
    google::sync_calendar_categories(
        &app,
        standard_plan,
        live_days,
        hidden_courses,
        holidays,
        termine,
        only_dates,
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
            google_sync_calendar,
            google_pull_calendar
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von planer.");
}
