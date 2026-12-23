use serde::Serialize;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudItem {
    pub id: String,
    pub name: String,
    pub kind: String, // "folder" | "file"
    pub size_bytes: Option<u64>,
    pub updated_at: String,
    pub web_view_link: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OneDriveStatus {
    pub connected: bool,
    pub root_path: Option<String>,
}

pub fn find_onedrive_root() -> Option<PathBuf> {
    let candidates = [
        env::var("OneDrive").ok(),
        env::var("OneDriveConsumer").ok(),
        env::var("OneDriveCommercial").ok(),
        env::var("USERPROFILE")
            .ok()
            .map(|p| format!("{p}\\OneDrive")),
    ];

    for c in candidates.into_iter().flatten() {
        let p = PathBuf::from(c);
        if p.is_dir() {
            return Some(p);
        }
    }
    None
}

pub fn get_status() -> OneDriveStatus {
    let root = find_onedrive_root();
    OneDriveStatus {
        connected: root.is_some(),
        root_path: root.map(|p| p.to_string_lossy().into_owned()),
    }
}

fn resolve_dir(folder_id: &str) -> Result<PathBuf, String> {
    let msg = if cfg!(target_os = "android") {
        "OneDrive auf Android benötigt Microsoft-Login (folgt im nächsten Update) – aktuell steht auf Android Google Drive zur Verfügung."
    } else {
        "Kein lokaler OneDrive-Ordner gefunden. Bitte OneDrive unter Windows anmelden."
    };
    let root = find_onedrive_root().ok_or_else(|| msg.to_string())?;
    if folder_id.is_empty() || folder_id == "root" {
        return Ok(root);
    }
    let target = PathBuf::from(folder_id);
    // Sicherheits-Check: nur innerhalb des OneDrive-Ordners bleiben
    let root_canon = root.canonicalize().unwrap_or(root.clone());
    let target_canon = target
        .canonicalize()
        .map_err(|_| "Ordner nicht gefunden.".to_string())?;
    if !target_canon.starts_with(&root_canon) {
        return Err("Zugriff außerhalb des OneDrive-Ordners blockiert.".to_string());
    }
    Ok(target_canon)
}

pub fn list_files(folder_id: &str) -> Result<Vec<CloudItem>, String> {
    let dir = resolve_dir(folder_id)?;
    let read_dir = fs::read_dir(&dir).map_err(|e| format!("Fehler beim Lesen: {e}"))?;
    let mut items = Vec::new();

    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name.eq_ignore_ascii_case("desktop.ini") {
            continue;
        }
        let path = entry.path();
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        let updated_at = meta
            .modified()
            .ok()
            .map(|t| {
                let dt: chrono::DateTime<chrono::Local> = t.into();
                dt.format("%d.%m.%Y").to_string()
            })
            .unwrap_or_default();

        let full = path.to_string_lossy().into_owned();
        items.push(CloudItem {
            id: full.clone(),
            name,
            kind: if is_dir { "folder" } else { "file" }.to_string(),
            size_bytes: if is_dir { None } else { Some(meta.len()) },
            updated_at,
            web_view_link: Some(full),
        });
    }

    items.sort_by(|a, b| {
        let a_dir = a.kind == "folder";
        let b_dir = b.kind == "folder";
        b_dir
            .cmp(&a_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(items)
}

pub fn create_folder(name: &str, parent_id: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty() || clean.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("Ungültiger Ordnername.".to_string());
    }
    let parent = resolve_dir(parent_id)?;
    let target = parent.join(clean);
    fs::create_dir_all(&target).map_err(|e| format!("Ordner-Fehler: {e}"))?;
    Ok(format!("Ordner '{clean}' in OneDrive erstellt."))
}

pub fn upload_bytes(filename: &str, bytes: &[u8], parent_id: &str) -> Result<String, String> {
    let parent = resolve_dir(parent_id)?;
    let safe_name = Path::new(filename)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| "Ungültiger Dateiname.".to_string())?;
    let target = parent.join(&safe_name);
    fs::write(&target, bytes).map_err(|e| format!("Speicherfehler: {e}"))?;
    Ok(format!("'{safe_name}' in OneDrive gespeichert."))
}

pub fn delete_item(item_id: &str) -> Result<String, String> {
    let target = resolve_dir(item_id)?;
    let root = find_onedrive_root().unwrap();
    if target.canonicalize().unwrap_or(target.clone()) == root.canonicalize().unwrap_or(root) {
        return Err("Der Hauptordner kann nicht gelöscht werden.".to_string());
    }
    if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| format!("Fehler beim Löschen: {e}"))?;
    } else {
        fs::remove_file(&target).map_err(|e| format!("Fehler beim Löschen: {e}"))?;
    }
    Ok("Aus OneDrive entfernt.".to_string())
}

pub fn open_path_or_url(target: &str) -> Result<(), String> {
    open::that(target).map_err(|e| format!("Konnte '{target}' nicht öffnen: {e}"))
}
