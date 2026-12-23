use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const DATA_FILENAME: &str = "schulplaner_daten.json";

/// Liefert den plattformübergreifenden Speicherpfad (Windows AppData, Android App-Files).
pub fn data_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("App-Datenverzeichnis nicht verfügbar: {e}"))?;
    Ok(dir.join(DATA_FILENAME))
}

pub fn read_raw(app: &AppHandle) -> Result<Option<String>, String> {
    let path = data_file_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Konnte Daten nicht lesen ({}): {e}", path.display()))?;
    Ok(Some(content))
}

pub fn write_raw(app: &AppHandle, json: &str) -> Result<(), String> {
    let path = data_file_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Konnte Ordner nicht anlegen: {e}"))?;
    }
    // Erst in Temp-Datei schreiben und dann atomar ersetzen, um Datenverlust zu vermeiden
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, json).map_err(|e| format!("Fehler beim Schreiben: {e}"))?;
    fs::rename(&tmp_path, &path).map_err(|e| format!("Fehler beim Speichern: {e}"))?;
    Ok(())
}
