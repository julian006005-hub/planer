use crate::onedrive::CloudItem;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

const CREDS_FILENAME: &str = "google_credentials.json";
const TOKEN_FILENAME: &str = "google_token.json";
const SCOPES: &str = "https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/drive";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleStatus {
    pub has_credentials: bool,
    pub connected: bool,
    pub email: Option<String>,
}

#[derive(Debug, Deserialize)]
struct InstalledCredsWrapper {
    installed: Option<GoogleClientCreds>,
    web: Option<GoogleClientCreds>,
}

#[derive(Debug, Clone, Deserialize)]
struct GoogleClientCreds {
    client_id: String,
    client_secret: String,
    #[serde(default = "default_token_uri")]
    token_uri: String,
}

fn default_token_uri() -> String {
    "https://oauth2.googleapis.com/token".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredToken {
    access_token: String,
    refresh_token: Option<String>,
    expires_at: Option<i64>,
    token_uri: Option<String>,
    client_id: Option<String>,
    client_secret: Option<String>,
    email: Option<String>,
}

fn creds_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("App-Datenverzeichnis fehlt: {e}"))?;
    let _ = fs::create_dir_all(&dir);
    Ok(dir.join(CREDS_FILENAME))
}

fn token_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("App-Datenverzeichnis fehlt: {e}"))?;
    let _ = fs::create_dir_all(&dir);
    Ok(dir.join(TOKEN_FILENAME))
}

fn builtin_creds() -> Option<GoogleClientCreds> {
    let client_id = option_env!("GOOGLE_OAUTH_CLIENT_ID")?;
    let client_secret = option_env!("GOOGLE_OAUTH_CLIENT_SECRET")?;
    if client_id.trim().is_empty() || client_secret.trim().is_empty() {
        return None;
    }
    Some(GoogleClientCreds {
        client_id: client_id.trim().to_string(),
        client_secret: client_secret.trim().to_string(),
        token_uri: default_token_uri(),
    })
}

fn load_creds(app: &AppHandle) -> Result<GoogleClientCreds, String> {
    let p = creds_path(app)?;
    if p.exists() {
        let raw = fs::read_to_string(&p).map_err(|e| format!("Fehler beim Lesen: {e}"))?;
        let wrap: InstalledCredsWrapper =
            serde_json::from_str(&raw).map_err(|e| format!("Ungültige credentials.json: {e}"))?;
        return wrap
            .installed
            .or(wrap.web)
            .ok_or_else(|| "Keine OAuth-Client-Daten in credentials.json gefunden.".to_string());
    }
    if let Some(c) = builtin_creds() {
        return Ok(c);
    }
    Err("Bitte zuerst deine Google 'credentials.json' einmalig laden.".to_string())
}

fn load_token(app: &AppHandle) -> Option<StoredToken> {
    let p = token_path(app).ok()?;
    if !p.exists() {
        return None;
    }
    let raw = fs::read_to_string(p).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_token(app: &AppHandle, tok: &StoredToken) -> Result<(), String> {
    let p = token_path(app)?;
    let json = serde_json::to_string_pretty(tok).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| format!("Token konnte nicht gespeichert werden: {e}"))
}

pub fn save_credentials_json(app: &AppHandle, json: &str) -> Result<GoogleStatus, String> {
    // Validieren vor dem Speichern
    let wrap: InstalledCredsWrapper =
        serde_json::from_str(json).map_err(|e| format!("Ungültige credentials.json: {e}"))?;
    if wrap.installed.is_none() && wrap.web.is_none() {
        return Err("Die JSON enthält kein 'installed'- oder 'web'-OAuth-Objekt.".to_string());
    }
    let p = creds_path(app)?;
    fs::write(p, json).map_err(|e| format!("Konnte credentials.json nicht speichern: {e}"))?;
    Ok(get_status(app))
}

pub fn disconnect(app: &AppHandle) -> Result<(), String> {
    let p = token_path(app)?;
    if p.exists() {
        let _ = fs::remove_file(p);
    }
    Ok(())
}

pub fn get_status(app: &AppHandle) -> GoogleStatus {
    let has_creds = creds_path(app).map(|p| p.exists()).unwrap_or(false) || builtin_creds().is_some();
    let tok = load_token(app);
    GoogleStatus {
        has_credentials: has_creds || tok.as_ref().and_then(|t| t.refresh_token.as_ref()).is_some(),
        connected: tok.is_some(),
        email: tok.and_then(|t| t.email),
    }
}

async fn get_valid_access_token(app: &AppHandle) -> Result<String, String> {
    let mut tok = load_token(app).ok_or_else(|| "Nicht mit Google verbunden.".to_string())?;
    let now = Utc::now().timestamp();

    if tok.expires_at.map(|e| e - 60 > now).unwrap_or(false) {
        return Ok(tok.access_token);
    }

    let refresh_token = tok
        .refresh_token
        .clone()
        .ok_or_else(|| "Google-Sitzung abgelaufen. Bitte neu verbinden.".to_string())?;

    let (client_id, client_secret, token_uri) = if let (Some(id), Some(sec)) =
        (tok.client_id.clone(), tok.client_secret.clone())
    {
        (
            id,
            sec,
            tok.token_uri
                .clone()
                .unwrap_or_else(default_token_uri),
        )
    } else {
        let creds = load_creds(app)?;
        (creds.client_id, creds.client_secret, creds.token_uri)
    };

    let client = reqwest::Client::new();
    let resp = client
        .post(&token_uri)
        .form(&[
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|e| format!("Token-Refresh fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Google Token-Refresh HTTP {}", resp.status().as_u16()));
    }

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let new_access = body["access_token"]
        .as_str()
        .ok_or_else(|| "Kein access_token erhalten.".to_string())?
        .to_string();
    let expires_in = body["expires_in"].as_i64().unwrap_or(3600);

    tok.access_token = new_access.clone();
    tok.expires_at = Some(now + expires_in);
    let _ = save_token(app, &tok);
    Ok(new_access)
}

pub async fn login_interactive(
    app: &AppHandle,
    login_hint: Option<String>,
) -> Result<GoogleStatus, String> {
    let creds = load_creds(app)?;

    // Lokaler Loopback-Server für den OAuth2-Redirect
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Konnte lokalen Login-Port nicht öffnen: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}");

    let mut auth_url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")
        .map_err(|e| e.to_string())?;
    {
        let mut qp = auth_url.query_pairs_mut();
        qp.append_pair("client_id", &creds.client_id)
            .append_pair("redirect_uri", &redirect_uri)
            .append_pair("response_type", "code")
            .append_pair("scope", SCOPES)
            .append_pair("access_type", "offline")
            .append_pair("prompt", "consent");
        if let Some(ref hint) = login_hint {
            if !hint.trim().is_empty() {
                qp.append_pair("login_hint", hint.trim());
            }
        }
    }

    // Nutzt Tauri's plattformübergreifendes Opener-Plugin (funktioniert auf Windows UND Android!)
    app.opener()
        .open_url(auth_url.as_str(), None::<&str>)
        .map_err(|e| format!("Browser konnte nicht geöffnet werden: {e}"))?;

    // Maximal 3 Minuten auf die Google-Antwort warten
    let accept_res = tokio::time::timeout(
        std::time::Duration::from_secs(180),
        listener.accept(),
    )
    .await
    .map_err(|_| "Zeitüberschreitung beim Google-Login.".to_string())?
    .map_err(|e| e.to_string())?;

    let (mut socket, _) = accept_res;
    let mut buf = vec![0u8; 4096];
    let n = socket.read(&mut buf).await.map_err(|e| e.to_string())?;
    let req_str = String::from_utf8_lossy(&buf[..n]);
    let first_line = req_str.lines().next().unwrap_or("");
    let path_part = first_line.split_whitespace().nth(1).unwrap_or("/");
    let full = format!("{redirect_uri}{path_part}");
    let parsed = Url::parse(&full).map_err(|e| e.to_string())?;

    let code = parsed
        .query_pairs()
        .find(|(k, _)| k == "code")
        .map(|(_, v)| v.into_owned());

    let response_html = if code.is_some() {
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body style='font-family:sans-serif;padding:40px;background:#0d0e11;color:#f2f3f5'><h2>Google erfolgreich verbunden!</h2><p>Du kannst dieses Fenster schließen und zu <b>planer.</b> zurückkehren.</p></body></html>"
    } else {
        "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><body style='font-family:sans-serif;padding:40px'><h2>Login abgebrochen</h2></body></html>"
    };
    let _ = socket.write_all(response_html.as_bytes()).await;
    let _ = socket.shutdown().await;

    let code = code.ok_or_else(|| "Google-Login abgebrochen (kein Code erhalten).".to_string())?;

    // Authorization Code gegen Access & Refresh Token tauschen
    let client = reqwest::Client::new();
    let resp = client
        .post(&creds.token_uri)
        .form(&[
            ("code", code.as_str()),
            ("client_id", creds.client_id.as_str()),
            ("client_secret", creds.client_secret.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
        .map_err(|e| format!("Token-Austausch fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        let err_txt = resp.text().await.unwrap_or_default();
        return Err(format!("Google Token-Fehler: {err_txt}"));
    }

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let access_token = body["access_token"]
        .as_str()
        .ok_or_else(|| "Kein access_token erhalten.".to_string())?
        .to_string();
    let refresh_token = body["refresh_token"].as_str().map(|s| s.to_string());
    let expires_in = body["expires_in"].as_i64().unwrap_or(3600);

    let tok = StoredToken {
        access_token,
        refresh_token,
        expires_at: Some(Utc::now().timestamp() + expires_in),
        token_uri: Some(creds.token_uri),
        client_id: Some(creds.client_id),
        client_secret: Some(creds.client_secret),
        email: login_hint.filter(|h| !h.trim().is_empty()),
    };
    save_token(app, &tok)?;
    Ok(get_status(app))
}

pub async fn list_drive_files(app: &AppHandle, folder_id: &str) -> Result<Vec<CloudItem>, String> {
    let token = get_valid_access_token(app).await?;
    let target = if folder_id.is_empty() { "root" } else { folder_id };
    let query = format!("'{target}' in parents and trashed = false");

    let client = reqwest::Client::new();
    let resp = client
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(&token)
        .query(&[
            ("q", query.as_str()),
            ("pageSize", "100"),
            ("orderBy", "folder,name"),
            ("fields", "files(id,name,mimeType,size,modifiedTime,webViewLink)"),
        ])
        .send()
        .await
        .map_err(|e| format!("Drive-Fehler: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Google Drive HTTP {}", resp.status().as_u16()));
    }

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    if let Some(files) = body["files"].as_array() {
        for f in files {
            let mime = f["mimeType"].as_str().unwrap_or("");
            let is_dir = mime == "application/vnd.google-apps.folder";
            let size_bytes = f["size"]
                .as_str()
                .and_then(|s| s.parse::<u64>().ok());
            let updated_at = f["modifiedTime"]
                .as_str()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.format("%d.%m.%Y").to_string())
                .unwrap_or_default();

            items.push(CloudItem {
                id: f["id"].as_str().unwrap_or("").to_string(),
                name: f["name"].as_str().unwrap_or("Unbenannt").to_string(),
                kind: if is_dir { "folder" } else { "file" }.to_string(),
                size_bytes: if is_dir { None } else { size_bytes },
                updated_at,
                web_view_link: f["webViewLink"].as_str().map(|s| s.to_string()),
            });
        }
    }
    Ok(items)
}

pub async fn create_drive_folder(
    app: &AppHandle,
    name: &str,
    parent_id: &str,
) -> Result<String, String> {
    let token = get_valid_access_token(app).await?;
    let parent = if parent_id.is_empty() { "root" } else { parent_id };
    let payload = serde_json::json!({
        "name": name.trim(),
        "mimeType": "application/vnd.google-apps.folder",
        "parents": [parent]
    });

    let client = reqwest::Client::new();
    let resp = client
        .post("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(&token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Drive-Fehler: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Ordner erstellen HTTP {}", resp.status().as_u16()));
    }
    Ok(format!("Ordner '{}' in Google Drive erstellt.", name.trim()))
}

pub async fn upload_drive_bytes(
    app: &AppHandle,
    filename: &str,
    bytes: Vec<u8>,
    mime_type: &str,
    parent_id: &str,
) -> Result<String, String> {
    let token = get_valid_access_token(app).await?;
    let parent = if parent_id.is_empty() { "root" } else { parent_id };
    let boundary = "planer_v2_multipart_boundary";
    let metadata = serde_json::json!({
        "name": filename,
        "parents": [parent]
    });

    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}\r\nContent-Type: {}\r\n\r\n",
            metadata,
            if mime_type.is_empty() { "application/octet-stream" } else { mime_type }
        )
        .as_bytes(),
    );
    body.extend_from_slice(&bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let client = reqwest::Client::new();
    let resp = client
        .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        .bearer_auth(&token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Upload-Fehler: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Drive-Upload HTTP {}", resp.status().as_u16()));
    }
    Ok(format!("'{filename}' in Google Drive hochgeladen."))
}

pub async fn delete_drive_item(app: &AppHandle, file_id: &str) -> Result<String, String> {
    let token = get_valid_access_token(app).await?;
    let client = reqwest::Client::new();
    let url = format!("https://www.googleapis.com/drive/v3/files/{file_id}");
    let resp = client
        .delete(url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Drive-Löschfehler: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Drive-Löschen HTTP {}", resp.status().as_u16()));
    }
    Ok("Aus Google Drive entfernt.".to_string())
}

// ============================================================
// GERÄTE-SYNC ÜBER GOOGLE DRIVE (OHNE SERVER, OHNE PASSWÖRTER)
// ============================================================

const SYNC_FOLDER_NAME: &str = "planer. Sync";
const SYNC_FILE_NAME: &str = "planer-cloud-sync-v1.json";

fn sync_ids_cache() -> &'static tokio::sync::Mutex<Option<(String, Option<String>)>> {
    static CACHE: OnceLock<tokio::sync::Mutex<Option<(String, Option<String>)>>> = OnceLock::new();
    CACHE.get_or_init(|| tokio::sync::Mutex::new(None))
}

async fn ensure_sync_folder(client: &reqwest::Client, token: &str) -> Result<String, String> {
    let query = format!(
        "name = '{SYNC_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
    );
    let resp = client
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .query(&[("q", query.as_str()), ("pageSize", "5"), ("fields", "files(id,name)")])
        .send()
        .await
        .map_err(|e| format!("Drive-Sync-Ordnerfehler: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Sync-Ordner-Suche HTTP {}", resp.status().as_u16()));
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(id) = body["files"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|f| f["id"].as_str())
    {
        return Ok(id.to_string());
    }

    let payload = serde_json::json!({
        "name": SYNC_FOLDER_NAME,
        "mimeType": "application/vnd.google-apps.folder",
        "parents": ["root"]
    });
    let create_resp = client
        .post("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Sync-Ordner erstellen fehlgeschlagen: {e}"))?;

    if !create_resp.status().is_success() {
        return Err(format!(
            "Sync-Ordner HTTP {}",
            create_resp.status().as_u16()
        ));
    }
    let created: serde_json::Value = create_resp.json().await.map_err(|e| e.to_string())?;
    created["id"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "Sync-Ordner-ID fehlt.".to_string())
}

async fn find_sync_file_id(
    client: &reqwest::Client,
    token: &str,
    folder_id: &str,
) -> Result<Option<String>, String> {
    let query = format!("name = '{SYNC_FILE_NAME}' and '{folder_id}' in parents and trashed = false");
    let resp = client
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .query(&[
            ("q", query.as_str()),
            ("pageSize", "5"),
            ("orderBy", "modifiedTime desc"),
            ("fields", "files(id,modifiedTime)"),
        ])
        .send()
        .await
        .map_err(|e| format!("Sync-Dateisuche fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Sync-Suche HTTP {}", resp.status().as_u16()));
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(body["files"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|f| f["id"].as_str())
        .map(|s| s.to_string()))
}

pub async fn cloud_sync_pull(app: &AppHandle) -> Result<Option<String>, String> {
    let token = get_valid_access_token(app).await?;
    let client = http_client();

    let (folder_id, cached_file_id) = {
        let mut cache = sync_ids_cache().lock().await;
        if let Some((fid, f_id)) = cache.clone() {
            (fid, f_id)
        } else {
            let fid = ensure_sync_folder(client, &token).await?;
            let f_id = find_sync_file_id(client, &token, &fid).await?;
            *cache = Some((fid.clone(), f_id.clone()));
            (fid, f_id)
        }
    };

    let file_id = match cached_file_id {
        Some(id) => id,
        None => {
            let found = find_sync_file_id(client, &token, &folder_id).await?;
            if let Some(ref id) = found {
                let mut cache = sync_ids_cache().lock().await;
                *cache = Some((folder_id.clone(), Some(id.clone())));
            }
            match found {
                Some(id) => id,
                None => return Ok(None),
            }
        }
    };

    let url = format!("https://www.googleapis.com/drive/v3/files/{file_id}?alt=media");
    let resp = client
        .get(&url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Cloud-Sync-Download fehlgeschlagen: {e}"))?;

    if resp.status().as_u16() == 404 {
        let mut cache = sync_ids_cache().lock().await;
        *cache = None;
        return Ok(None);
    }
    if !resp.status().is_success() {
        return Err(format!("Cloud-Sync-Pull HTTP {}", resp.status().as_u16()));
    }

    let text = resp.text().await.map_err(|e| e.to_string())?;
    Ok(Some(text))
}

pub async fn cloud_sync_push(app: &AppHandle, json: String) -> Result<String, String> {
    let token = get_valid_access_token(app).await?;
    let client = http_client();

    let (_folder_id, cached_file_id) = {
        let mut cache = sync_ids_cache().lock().await;
        if let Some((fid, f_id)) = cache.clone() {
            (fid, f_id)
        } else {
            let fid = ensure_sync_folder(client, &token).await?;
            let f_id = find_sync_file_id(client, &token, &fid).await?;
            *cache = Some((fid.clone(), f_id.clone()));
            (fid, f_id)
        }
    };

    if let Some(file_id) = cached_file_id {
        let url = format!(
            "https://www.googleapis.com/upload/drive/v3/files/{file_id}?uploadType=media"
        );
        let resp = client
            .patch(&url)
            .bearer_auth(&token)
            .header("Content-Type", "application/json; charset=UTF-8")
            .body(json.clone())
            .send()
            .await
            .map_err(|e| format!("Cloud-Sync-Upload fehlgeschlagen: {e}"))?;

        if resp.status().is_success() {
            return Ok(file_id);
        }
        if resp.status().as_u16() != 404 {
            return Err(format!("Cloud-Sync-Push HTTP {}", resp.status().as_u16()));
        }
        // Falls Datei im Drive gelöscht wurde -> Cache leeren und neu anlegen
        let mut cache = sync_ids_cache().lock().await;
        *cache = None;
    }

    let target_folder = ensure_sync_folder(client, &token).await?;
    let boundary = "planer_cloud_sync_boundary";
    let metadata = serde_json::json!({
        "name": SYNC_FILE_NAME,
        "parents": [target_folder],
        "mimeType": "application/json"
    });
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
            metadata
        )
        .as_bytes(),
    );
    body.extend_from_slice(json.as_bytes());
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let resp = client
        .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        .bearer_auth(&token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Cloud-Sync-Erstellung fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Cloud-Sync-Create HTTP {}",
            resp.status().as_u16()
        ));
    }

    let created: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let new_id = created["id"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "Cloud-Sync-Datei-ID fehlt.".to_string())?;
    let mut cache = sync_ids_cache().lock().await;
    *cache = Some((target_folder, Some(new_id.clone())));
    Ok(new_id)
}

// ============================================================
// GOOGLE KALENDER v3 – KATEGORISIERTER & DUPLIKATFREIER SYNC
// ============================================================

use crate::holidays::HolidayEntry;
use crate::vpmobil::{extract_course_from_info, StandardPlanSlot};
use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

static LEGACY_PRIMARY_CLEANED: AtomicBool = AtomicBool::new(false);

fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .pool_max_idle_per_host(12)
            .build()
            .expect("HTTP-Client konnte nicht erstellt werden")
    })
}

fn sync_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn calendar_ids_cache() -> &'static tokio::sync::Mutex<Option<(String, String, String)>> {
    static CACHE: OnceLock<tokio::sync::Mutex<Option<(String, String, String)>>> = OnceLock::new();
    CACHE.get_or_init(|| tokio::sync::Mutex::new(None))
}

fn fnv1a_hash(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in input.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn local_day_bounds_rfc3339(start_date: NaiveDate, end_date: NaiveDate) -> (String, String) {
    let start_naive = start_date.and_hms_opt(0, 0, 0).unwrap();
    let end_naive = end_date.and_hms_opt(23, 59, 59).unwrap();
    let start_dt = Local
        .from_local_datetime(&start_naive)
        .earliest()
        .map(|d| d.to_rfc3339())
        .unwrap_or_else(|| format!("{}T00:00:00+01:00", start_date.format("%Y-%m-%d")));
    let end_dt = Local
        .from_local_datetime(&end_naive)
        .latest()
        .map(|d| d.to_rfc3339())
        .unwrap_or_else(|| format!("{}T23:59:59+01:00", end_date.format("%Y-%m-%d")));
    (start_dt, end_dt)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CalendarTermin {
    pub id: u64,
    pub titel: String,
    pub datum: String,
    #[serde(rename = "endDatum")]
    pub end_datum: Option<String>,
    pub stunde: String,
    pub start: String,
    pub ende: String,
    pub raum: String,
    pub typ: String,
    pub fach: String,
    #[serde(default)]
    pub wichtig: bool,
    pub erinnerung: Option<String>,
    pub notiz: Option<String>,
    pub google_id: String,
    #[serde(default)]
    pub google_event_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncResult {
    pub ok: bool,
    pub message: String,
    pub until_date: String,
    pub school_count: usize,
    pub exam_count: usize,
    pub reminder_count: usize,
    pub created_count: usize,
    pub updated_count: usize,
    pub deleted_count: usize,
    pub unchanged_count: usize,
    pub event_id_map: HashMap<String, String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPullResult {
    pub ok: bool,
    pub message: String,
    pub updated_termine: Vec<CalendarTermin>,
    pub added_termine: Vec<CalendarTermin>,
    pub deleted_ids: Vec<u64>,
    pub confirmed_event_ids: HashMap<String, String>,
    pub pulled_live_days: BTreeMap<String, Vec<StandardPlanSlot>>,
}

#[derive(Debug, Clone)]
struct ExistingEvent {
    id: String,
    summary: String,
    location: String,
    description: String,
    #[allow(dead_code)]
    start_key: String,
    end_key: String,
    is_all_day: bool,
    #[allow(dead_code)]
    color_id: String,
    reminder_minutes: Option<i64>,
    source: String,
    sync_key: String,
    sync_hash: String,
    termin_id: Option<u64>,
}

#[derive(Debug, Clone)]
struct DesiredEvent {
    sync_key: String,
    sync_hash: String,
    #[allow(dead_code)]
    start_key: String,
    termin_id: Option<u64>,
    body: serde_json::Value,
}

#[derive(Debug, PartialEq)]
struct DiffPlan {
    to_create: Vec<(String, Option<u64>, serde_json::Value)>,
    to_update: Vec<(String, Option<u64>, String, serde_json::Value)>, // (sync_key, termin_id, event_id, body)
    to_delete: Vec<String>,
    unchanged: Vec<(String, Option<u64>, String)>, // (sync_key, termin_id, event_id)
}

fn is_exam_type(typ: &str) -> bool {
    matches!(
        typ.trim().to_lowercase().as_str(),
        "klausur" | "klassenarbeit" | "test" | "referat"
    )
}

fn is_cancelled_slot(slot: &StandardPlanSlot) -> bool {
    let f = slot.fach.trim();
    let info = slot.info.as_deref().unwrap_or("").to_lowercase();
    f == "---"
        || f.is_empty()
        || info.contains("entfällt")
        || info.contains("entfall")
        || info.contains("fällt aus")
        || info.contains("ausfall")
        || info.contains("selbstaufgabe")
        || info.contains("selbstständig")
        || info.contains("selbststaendig")
        || info.contains("selbst.")
        || info.contains("eigenarbeit")
        || info.contains("aufgaben vom")
        || info == "eva"
        || info.contains(" eva ")
}

fn is_holiday(iso: &str, holidays: &[HolidayEntry]) -> bool {
    holidays
        .iter()
        .any(|h| iso >= h.start.as_str() && iso <= h.end.as_str())
}

fn time_to_minutes(t: &str) -> u32 {
    let mut parts = t.trim().split(':');
    let h = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(99);
    let m = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    h * 60 + m
}

fn reminder_json(code: Option<&str>) -> serde_json::Value {
    let minutes = match code.unwrap_or("none") {
        "at_lesson" => Some(10),
        "1d" => Some(1440),
        "3d" => Some(4320),
        "7d" => Some(10080),
        _ => None,
    };
    match minutes {
        Some(m) => serde_json::json!({
            "useDefault": false,
            "overrides": [{ "method": "popup", "minutes": m }]
        }),
        None => serde_json::json!({
            "useDefault": false,
            "overrides": []
        }),
    }
}

/// Sucht einen bestehenden Kalender mit exakt diesem Namen oder erstellt ihn neu.
async fn ensure_calendar(
    client: &reqwest::Client,
    token: &str,
    summary: &str,
    color_id: &str,
) -> Result<String, String> {
    let resp = client
        .get("https://www.googleapis.com/calendar/v3/users/me/calendarList")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Kalenderliste fehlgeschlagen: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Kalenderliste HTTP {}", resp.status().as_u16()));
    }

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if let Some(items) = body["items"].as_array() {
        for item in items {
            if item["summary"].as_str() == Some(summary) {
                if let Some(id) = item["id"].as_str() {
                    return Ok(id.to_string());
                }
            }
        }
    }

    let create_resp = client
        .post("https://www.googleapis.com/calendar/v3/calendars")
        .bearer_auth(token)
        .json(&serde_json::json!({
            "summary": summary,
            "timeZone": "Europe/Berlin"
        }))
        .send()
        .await
        .map_err(|e| format!("Kalender erstellen fehlgeschlagen: {e}"))?;

    if !create_resp.status().is_success() {
        return Err(format!(
            "Kalender '{summary}' konnte nicht erstellt werden (HTTP {})",
            create_resp.status().as_u16()
        ));
    }

    let created: serde_json::Value = create_resp.json().await.map_err(|e| e.to_string())?;
    let cal_id = created["id"]
        .as_str()
        .ok_or_else(|| "Keine Kalender-ID erhalten.".to_string())?
        .to_string();

    // Farbe setzen (best effort)
    let encoded_id = url::form_urlencoded::byte_serialize(cal_id.as_bytes()).collect::<String>();
    let _ = client
        .patch(format!(
            "https://www.googleapis.com/calendar/v3/users/me/calendarList/{encoded_id}"
        ))
        .bearer_auth(token)
        .json(&serde_json::json!({ "colorId": color_id }))
        .send()
        .await;

    Ok(cal_id)
}

fn normalize_google_time(val: &serde_json::Value) -> (String, bool) {
    if let Some(d) = val["date"].as_str() {
        return (d.trim().to_string(), true);
    }
    if let Some(dt) = val["dateTime"].as_str() {
        // "2027-01-05T07:55:00+01:00" -> "2027-01-05T07:55"
        if dt.len() >= 16 {
            return (dt[..16].to_string(), false);
        }
        return (dt.to_string(), false);
    }
    (String::new(), false)
}

fn reminder_minutes_from_code(code: Option<&str>) -> Option<i64> {
    match code.unwrap_or("none") {
        "at_lesson" => Some(10),
        "1d" => Some(1440),
        "3d" => Some(4320),
        "7d" => Some(10080),
        _ => None,
    }
}

fn reminder_code_from_minutes(mins: Option<i64>) -> String {
    match mins {
        Some(m) if m <= 30 => "at_lesson".to_string(),
        Some(m) if m <= 1800 => "1d".to_string(),
        Some(m) if m <= 5000 => "3d".to_string(),
        Some(_) => "7d".to_string(),
        None => "none".to_string(),
    }
}

fn compute_event_hash(
    summary: &str,
    location: &str,
    description: &str,
    start_key: &str,
    end_key: &str,
    color_id: &str,
    reminder_minutes: Option<i64>,
) -> String {
    let rem = reminder_minutes
        .map(|m| m.to_string())
        .unwrap_or_default();
    fnv1a_hash(&format!(
        "{summary}\x1f{location}\x1f{description}\x1f{start_key}\x1f{end_key}\x1f{color_id}\x1f{rem}"
    ))
}

fn resolve_event_color<'a>(
    colors: &'a HashMap<String, String>,
    key: &str,
    default_id: &'a str,
) -> &'a str {
    let k = key.trim().to_lowercase();
    if let Some(v) = colors.get(&k).or_else(|| colors.get(key.trim())) {
        let vt = v.trim();
        if matches!(
            vt,
            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "11"
        ) {
            return vt;
        }
    }
    default_id
}

fn default_color_for_typ(typ: &str) -> &'static str {
    match typ.trim().to_lowercase().as_str() {
        "klausur" | "klassenarbeit" => "11",
        "test" => "6",
        "referat" => "4",
        "hausaufgabe" => "7",
        "abgabe" => "5",
        "erinnerung" => "9",
        "bemerkung" => "3",
        "veranstaltung" => "1",
        _ => "9",
    }
}

fn parse_google_summary(summary: &str, default_typ: &str) -> (String, String, String) {
    let s = summary.trim();
    // Option A Format: "6. Geschichte · Referat: Weimarer Republik" oder "6. Referat: Weimarer Republik"
    if let Some((left, right)) = s.split_once(" · ") {
        if let Some((typ, titel)) = right.split_once(':') {
            let fach_part = left
                .split_once('.')
                .map(|(_, rest)| rest.trim())
                .unwrap_or(left.trim());
            let clean_fach = if fach_part.is_empty() {
                "Allgemein".to_string()
            } else {
                fach_part.to_string()
            };
            let clean_typ = if typ.trim().is_empty() {
                default_typ.to_string()
            } else {
                typ.trim().to_string()
            };
            return (clean_typ, clean_fach, titel.trim().to_string());
        }
    }
    // Option A Format ohne Fach: "6. Erinnerung: Sekretariat"
    if let Some((dot_left, dot_right)) = s.split_once(". ") {
        if !dot_left.is_empty() && dot_left.chars().all(|c| c.is_ascii_digit()) {
            if let Some((typ, titel)) = dot_right.split_once(':') {
                let clean_typ = if typ.trim().is_empty() {
                    default_typ.to_string()
                } else {
                    typ.trim().to_string()
                };
                return (clean_typ, "Allgemein".to_string(), titel.trim().to_string());
            }
        }
    }
    if let Some(rest) = s.strip_prefix('[') {
        if let Some(close) = rest.find(']') {
            let typ = rest[..close].trim().to_string();
            let after = rest[close + 1..].trim();
            if let Some((fach, titel)) = after.split_once(':') {
                return (
                    if typ.is_empty() { default_typ.to_string() } else { typ },
                    fach.trim().to_string(),
                    titel.trim().to_string(),
                );
            }
            return (
                if typ.is_empty() { default_typ.to_string() } else { typ },
                "Allgemein".to_string(),
                after.to_string(),
            );
        }
    }
    (default_typ.to_string(), "Allgemein".to_string(), s.to_string())
}

fn parse_google_description(desc: &str) -> (String, Option<String>) {
    let mut stunde = String::new();
    let mut note_lines: Vec<&str> = Vec::new();
    for line in desc.lines() {
        let tr = line.trim();
        if let Some(rest) = tr.strip_prefix("Stunde:") {
            stunde = rest.trim().to_string();
        } else if tr.starts_with("Lehrer:") {
            continue;
        } else {
            note_lines.push(line);
        }
    }
    let joined = note_lines.join("\n").trim().to_string();
    let notiz = if joined.is_empty() { None } else { Some(joined) };
    (stunde, notiz)
}

async fn list_events_in_range(
    client: &reqwest::Client,
    token: &str,
    calendar_id: &str,
    time_min: &str,
    time_max: &str,
    private_tag: Option<&str>,
) -> Result<Vec<ExistingEvent>, String> {
    let encoded_cal =
        url::form_urlencoded::byte_serialize(calendar_id.as_bytes()).collect::<String>();
    let mut all_events = Vec::new();
    let mut page_token: Option<String> = None;

    loop {
        let mut req = client
            .get(format!(
                "https://www.googleapis.com/calendar/v3/calendars/{encoded_cal}/events"
            ))
            .bearer_auth(token)
            .query(&[
                ("timeMin", time_min),
                ("timeMax", time_max),
                ("singleEvents", "true"),
                ("showDeleted", "false"),
                ("maxResults", "2500"),
                (
                    "fields",
                    "nextPageToken,items(id,summary,location,description,colorId,start,end,reminders,extendedProperties/private)",
                ),
            ]);
        if let Some(tag) = private_tag {
            req = req.query(&[("privateExtendedProperty", tag)]);
        }
        if let Some(ref pt) = page_token {
            req = req.query(&[("pageToken", pt.as_str())]);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("Events lesen fehlgeschlagen: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("Google Events HTTP {}", resp.status().as_u16()));
        }

        let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        if let Some(items) = body["items"].as_array() {
            for ev in items {
                let Some(id) = ev["id"].as_str() else { continue };
                let (start_key, is_all_day) = normalize_google_time(&ev["start"]);
                let (end_key, _) = normalize_google_time(&ev["end"]);
                let priv_obj = &ev["extendedProperties"]["private"];
                let reminder_minutes = ev["reminders"]["overrides"]
                    .as_array()
                    .and_then(|arr| arr.first())
                    .and_then(|o| o["minutes"].as_i64());

                all_events.push(ExistingEvent {
                    id: id.to_string(),
                    summary: ev["summary"].as_str().unwrap_or("").to_string(),
                    location: ev["location"].as_str().unwrap_or("").to_string(),
                    description: ev["description"].as_str().unwrap_or("").to_string(),
                    start_key,
                    end_key,
                    is_all_day,
                    color_id: ev["colorId"].as_str().unwrap_or("").to_string(),
                    reminder_minutes,
                    source: priv_obj["source"].as_str().unwrap_or("").to_string(),
                    sync_key: priv_obj["syncKey"].as_str().unwrap_or("").to_string(),
                    sync_hash: priv_obj["syncHash"].as_str().unwrap_or("").to_string(),
                    termin_id: priv_obj["terminId"]
                        .as_str()
                        .and_then(|s| s.parse::<u64>().ok()),
                });
            }
        }

        page_token = body["nextPageToken"].as_str().map(|s| s.to_string());
        if page_token.is_none() {
            break;
        }
    }

    Ok(all_events)
}

/// Berechnet den minimalen Diff zwischen Ist-Zustand in Google Kalender und Soll-Zustand der App:
/// - Unveränderte Events -> 0 HTTP-Aufrufe!
/// - Geänderte Events -> 1 PATCH in-place (kein Flackern, keine Duplikate!)
/// - Alt-Events (`schulplaner_auto` ohne `syncKey`) werden nach Möglichkeit per Startzeit / `terminId`
///   direkt in-place per PATCH migriert statt gelöscht + neu erstellt (halbiert API-Schreibzugriffe!).
/// - Doppelte `syncKey` oder doppelte Startzeiten im Schulkalender -> sofortiges DELETE der Duplikate!
fn desired_is_all_day(body: &serde_json::Value) -> bool {
    body["start"]["date"].is_string()
}

fn norm_hhmm(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let (h_s, m_s) = trimmed.split_once(':')?;
    let h: u32 = h_s.parse().ok()?;
    let m: u32 = m_s.get(..2).unwrap_or(m_s).parse().ok()?;
    if h > 23 || m > 59 {
        return None;
    }
    Some(format!("{h:02}:{m:02}"))
}

fn plan_calendar_diff(
    existing: &[ExistingEvent],
    desired: &[DesiredEvent],
    dedupe_by_start: bool,
) -> DiffPlan {
    let mut to_delete: Vec<String> = Vec::new();
    let mut by_key: HashMap<String, ExistingEvent> = HashMap::new();
    let mut legacy_by_start: HashMap<String, ExistingEvent> = HashMap::new();
    let mut legacy_by_termin: HashMap<u64, ExistingEvent> = HashMap::new();
    let mut seen_starts: HashSet<String> = HashSet::new();

    for ev in existing {
        if ev.source != "schulplaner_auto" && ev.source != "schulplaner_vpmobil" {
            continue;
        }
        // Sehr alte Python-Events immer aufräumen
        if ev.source == "schulplaner_vpmobil" {
            to_delete.push(ev.id.clone());
            continue;
        }
        // Alt-Events ohne syncKey -> für In-Place-PATCH-Migration aufheben statt blind löschen!
        if ev.sync_key.is_empty() {
            if let Some(tid) = ev.termin_id {
                if let std::collections::hash_map::Entry::Vacant(e) = legacy_by_termin.entry(tid) {
                    e.insert(ev.clone());
                } else {
                    to_delete.push(ev.id.clone());
                }
            } else if dedupe_by_start && !ev.start_key.is_empty() {
                if let std::collections::hash_map::Entry::Vacant(e) = legacy_by_start.entry(ev.start_key.clone()) {
                    e.insert(ev.clone());
                } else {
                    to_delete.push(ev.id.clone());
                }
            } else {
                to_delete.push(ev.id.clone());
            }
            continue;
        }
        // Doppelter syncKey -> Duplikat sofort löschen!
        if by_key.contains_key(&ev.sync_key) {
            to_delete.push(ev.id.clone());
            continue;
        }
        // Im Schulkalender zusätzlich nach exakter Startzeit deduplizieren!
        if dedupe_by_start && !ev.start_key.is_empty() && !seen_starts.insert(ev.start_key.clone()) {
            to_delete.push(ev.id.clone());
            continue;
        }
        by_key.insert(ev.sync_key.clone(), ev.clone());
    }

    let mut to_create = Vec::new();
    let mut to_update = Vec::new();
    let mut unchanged = Vec::new();
    let mut used_keys = HashSet::new();

    for d in desired {
        used_keys.insert(d.sync_key.clone());
        let d_all_day = desired_is_all_day(&d.body);
        if let Some(ex) = by_key.get(&d.sync_key) {
            if ex.is_all_day != d_all_day {
                // Google Calendar verbietet PATCH-Wechsel zwischen ganztägig (date) und Uhrzeit (dateTime)
                // -> sauber DELETE + POST statt HTTP 400 "Invalid start time."!
                to_delete.push(ex.id.clone());
                to_create.push((d.sync_key.clone(), d.termin_id, d.body.clone()));
            } else if ex.sync_hash == d.sync_hash && !ex.sync_hash.is_empty() {
                unchanged.push((d.sync_key.clone(), d.termin_id, ex.id.clone()));
            } else {
                to_update.push((d.sync_key.clone(), d.termin_id, ex.id.clone(), d.body.clone()));
            }
        } else if let Some(tid) = d.termin_id {
            if let Some(leg) = legacy_by_termin.remove(&tid) {
                if leg.is_all_day != d_all_day {
                    to_delete.push(leg.id);
                    to_create.push((d.sync_key.clone(), d.termin_id, d.body.clone()));
                } else {
                    to_update.push((d.sync_key.clone(), d.termin_id, leg.id, d.body.clone()));
                }
            } else {
                to_create.push((d.sync_key.clone(), d.termin_id, d.body.clone()));
            }
        } else if dedupe_by_start && !d.start_key.is_empty() {
            if let Some(leg) = legacy_by_start.remove(&d.start_key) {
                if leg.is_all_day != d_all_day {
                    to_delete.push(leg.id);
                    to_create.push((d.sync_key.clone(), d.termin_id, d.body.clone()));
                } else {
                    to_update.push((d.sync_key.clone(), d.termin_id, leg.id, d.body.clone()));
                }
            } else {
                to_create.push((d.sync_key.clone(), d.termin_id, d.body.clone()));
            }
        } else {
            to_create.push((d.sync_key.clone(), d.termin_id, d.body.clone()));
        }
    }

    for (k, ex) in by_key {
        if !used_keys.contains(&k) {
            to_delete.push(ex.id);
        }
    }
    for leg in legacy_by_start.into_values() {
        to_delete.push(leg.id);
    }
    for leg in legacy_by_termin.into_values() {
        to_delete.push(leg.id);
    }

    DiffPlan {
        to_create,
        to_update,
        to_delete,
        unchanged,
    }
}

fn global_write_gate() -> &'static Semaphore {
    static GATE: OnceLock<Semaphore> = OnceLock::new();
    // Maximal 2 gleichzeitige Schreibanfragen an Google Kalender -> vermeidet 403 rateLimitExceeded!
    GATE.get_or_init(|| Semaphore::new(2))
}

fn is_retryable_status(status: u16, body: &str) -> bool {
    if matches!(status, 429 | 500 | 502 | 503 | 504) {
        return true;
    }
    if status == 403 {
        let low = body.to_lowercase();
        return low.contains("ratelimitexceeded")
            || low.contains("userratelimitexceeded")
            || low.contains("quota");
    }
    false
}

async fn send_google_write_with_retry(
    client: &reqwest::Client,
    token: &str,
    method: reqwest::Method,
    url: &str,
    body: Option<&serde_json::Value>,
    allow_not_found: bool,
) -> Result<Option<serde_json::Value>, String> {
    let delays_ms = [700u64, 1400, 2800, 5000, 8000];
    let mut attempt = 0usize;

    loop {
        let _permit = global_write_gate()
            .acquire()
            .await
            .map_err(|e| e.to_string())?;

        // Sanftes Pacing (~120 ms), damit Google nie in das pro-Sekunde-Limit läuft
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;

        let mut req = client.request(method.clone(), url).bearer_auth(token);
        if let Some(b) = body {
            req = req.json(b);
        }

        let resp_res = req.send().await;
        drop(_permit);

        match resp_res {
            Ok(resp) => {
                let status = resp.status().as_u16();
                if allow_not_found && matches!(status, 404 | 410) {
                    return Ok(None);
                }
                if resp.status().is_success() {
                    if method == reqwest::Method::DELETE || status == 204 {
                        return Ok(None);
                    }
                    let json = resp.json::<serde_json::Value>().await.ok();
                    return Ok(json);
                }
                let txt = resp.text().await.unwrap_or_default();
                if is_retryable_status(status, &txt) && attempt < delays_ms.len() {
                    let wait = delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
                    continue;
                }
                return Err(format!("Google {method} HTTP {status}: {txt}"));
            }
            Err(e) => {
                if attempt < delays_ms.len() {
                    let wait = delays_ms[attempt];
                    attempt += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
                    continue;
                }
                return Err(format!("Google {method} Netzwerkfehler: {e}"));
            }
        }
    }
}

async fn apply_diff_plan(
    client: &reqwest::Client,
    token: &str,
    calendar_id: &str,
    plan: DiffPlan,
) -> Result<(usize, usize, usize, usize, HashMap<String, String>), String> {
    let encoded_cal = Arc::new(
        url::form_urlencoded::byte_serialize(calendar_id.as_bytes()).collect::<String>(),
    );
    let mut id_map: HashMap<String, String> = HashMap::new();
    let mut created = 0usize;
    let mut updated = 0usize;
    let mut deleted = 0usize;
    let unchanged_count = plan.unchanged.len();
    let mut first_err: Option<String> = None;

    for (_, termin_id, ev_id) in plan.unchanged {
        if let Some(tid) = termin_id {
            id_map.insert(tid.to_string(), ev_id);
        }
    }

    // Phase 1: DELETE (erst Duplikate/Altlasten sauber entfernen)
    let mut del_set: JoinSet<Result<(), String>> = JoinSet::new();
    for del_id in plan.to_delete {
        let client = client.clone();
        let token = token.to_string();
        let cal = encoded_cal.clone();
        del_set.spawn(async move {
            let encoded_ev =
                url::form_urlencoded::byte_serialize(del_id.as_bytes()).collect::<String>();
            let url = format!(
                "https://www.googleapis.com/calendar/v3/calendars/{cal}/events/{encoded_ev}"
            );
            send_google_write_with_retry(&client, &token, reqwest::Method::DELETE, &url, None, true)
                .await
                .map(|_| ())
        });
    }
    while let Some(res) = del_set.join_next().await {
        match res {
            Ok(Ok(())) => deleted += 1,
            Ok(Err(e)) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
            }
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(format!("Sync-Task-Fehler: {e}"));
                }
            }
        }
    }

    // Phase 2: PATCH (bestehende Events in-place aktualisieren / migrieren)
    let mut patch_set: JoinSet<Result<(Option<u64>, String), String>> = JoinSet::new();
    for (_, termin_id, ev_id, body) in plan.to_update {
        let client = client.clone();
        let token = token.to_string();
        let cal = encoded_cal.clone();
        patch_set.spawn(async move {
            let encoded_ev =
                url::form_urlencoded::byte_serialize(ev_id.as_bytes()).collect::<String>();
            let url = format!(
                "https://www.googleapis.com/calendar/v3/calendars/{cal}/events/{encoded_ev}"
            );
            send_google_write_with_retry(
                &client,
                &token,
                reqwest::Method::PATCH,
                &url,
                Some(&body),
                false,
            )
            .await?;
            Ok((termin_id, ev_id))
        });
    }
    while let Some(res) = patch_set.join_next().await {
        match res {
            Ok(Ok((tid, ev_id))) => {
                updated += 1;
                if let Some(t) = tid {
                    id_map.insert(t.to_string(), ev_id);
                }
            }
            Ok(Err(e)) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
            }
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(format!("Sync-Task-Fehler: {e}"));
                }
            }
        }
    }

    // Phase 3: POST (nur wirklich neue Events anlegen)
    let mut post_set: JoinSet<Result<(Option<u64>, Option<String>), String>> = JoinSet::new();
    for (_, termin_id, body) in plan.to_create {
        let client = client.clone();
        let token = token.to_string();
        let cal = encoded_cal.clone();
        post_set.spawn(async move {
            let url = format!("https://www.googleapis.com/calendar/v3/calendars/{cal}/events");
            let json = send_google_write_with_retry(
                &client,
                &token,
                reqwest::Method::POST,
                &url,
                Some(&body),
                false,
            )
            .await?;
            let id = json.and_then(|v| v["id"].as_str().map(|s| s.to_string()));
            Ok((termin_id, id))
        });
    }
    while let Some(res) = post_set.join_next().await {
        match res {
            Ok(Ok((tid, ev_id))) => {
                created += 1;
                if let (Some(t), Some(id)) = (tid, ev_id) {
                    id_map.insert(t.to_string(), id);
                }
            }
            Ok(Err(e)) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
            }
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(format!("Sync-Task-Fehler: {e}"));
                }
            }
        }
    }

    if let Some(err) = first_err {
        return Err(err);
    }

    Ok((created, updated, deleted, unchanged_count, id_map))
}

async fn get_cached_calendars(
    client: &reqwest::Client,
    token: &str,
) -> Result<(String, String, String), String> {
    let mut cache = calendar_ids_cache().lock().await;
    if let Some(ids) = cache.clone() {
        return Ok(ids);
    }
    let (s, e, r) = tokio::try_join!(
        ensure_calendar(client, token, "planer. · Schule", "9"),
        ensure_calendar(client, token, "planer. · Klausuren & Tests", "3"),
        ensure_calendar(client, token, "planer. · Erinnerungen", "5")
    )?;
    let ids = (s, e, r);
    *cache = Some(ids.clone());
    Ok(ids)
}

async fn clear_legacy_primary_once(
    client: &reqwest::Client,
    token: &str,
    time_min: &str,
    time_max: &str,
) {
    if LEGACY_PRIMARY_CLEANED.swap(true, Ordering::SeqCst) {
        return;
    }
    let encoded_cal = "primary";
    for tag in ["source=schulplaner_auto", "source=schulplaner_vpmobil"] {
        if let Ok(events) = list_events_in_range(client, token, encoded_cal, time_min, time_max, Some(tag)).await {
            for ev in events {
                let encoded_ev =
                    url::form_urlencoded::byte_serialize(ev.id.as_bytes()).collect::<String>();
                let _ = client
                    .delete(format!(
                        "https://www.googleapis.com/calendar/v3/calendars/{encoded_cal}/events/{encoded_ev}"
                    ))
                    .bearer_auth(token)
                    .send()
                    .await;
            }
        }
    }
}

fn format_course_nice(raw: &str) -> String {
    let cleaned = raw.trim();
    if cleaned.is_empty() {
        return String::new();
    }
    let lower = cleaned.to_lowercase();
    let prefix = lower
        .trim_start_matches(|c: char| c.is_ascii_digit() || c.is_whitespace())
        .trim_end_matches(|c: char| c.is_ascii_digit() || c.is_whitespace());

    match prefix {
        "ma" => "Mathe".to_string(),
        "de" => "Deutsch".to_string(),
        "en" => "Englisch".to_string(),
        "ch" => "Chemie".to_string(),
        "bi" => "Biologie".to_string(),
        "ph" => "Physik".to_string(),
        "if" | "in" => "Informatik".to_string(),
        "ge" => "Geschichte".to_string(),
        "sk" => "Sozialkunde".to_string(),
        "kr" | "ev" => "Religion".to_string(),
        "et" => "Ethik".to_string(),
        "ku" => "Kunst".to_string(),
        "mu" => "Musik".to_string(),
        "sp" => "Sport".to_string(),
        "wr" => "Wirtschaft".to_string(),
        "fr" => "Französisch".to_string(),
        "la" => "Latein".to_string(),
        _ => cleaned.to_string(),
    }
}

fn norm_stunde(st: &str, start: &str) -> String {
    let trimmed = st.trim();
    if let Ok(n) = trimmed.parse::<u32>() {
        format!("std:{n}")
    } else if !start.trim().is_empty() {
        format!("t:{}", start.trim())
    } else {
        String::new()
    }
}

/// Führt Live-Plan & Standard-Plan exakt wie im Frontend zusammen:
/// - Löst "---"-Ausfälle über den VpMobil-Infotext (z.B. "if1 Frau Muster fällt aus") und Standard-Plan auf!
/// - Filtert ausgeblendete Kurse auch bei Ausfällen/Selbstaufgaben konsequent heraus (z.B. et1)!
/// - Ergänzt fehlende reguläre Stunden (z.B. 1./2. oder 7./8. Stunde) mit echtem Fachnamen als Ausfall!
/// - Garantiert pro Stunde höchstens 1 nicht-überlappenden Eintrag (100% volle Breite im Google Kalender!).
fn merge_and_dedupe_day(
    live: Option<&Vec<StandardPlanSlot>>,
    standard: &[StandardPlanSlot],
    hidden: &HashSet<String>,
) -> Vec<StandardPlanSlot> {
    let filtered_std: Vec<StandardPlanSlot> = standard
        .iter()
        .filter(|s| {
            let f = s.fach.trim();
            !f.is_empty() && f != "---" && !hidden.contains(f)
        })
        .cloned()
        .collect();

    let mut std_by_key: BTreeMap<String, StandardPlanSlot> = BTreeMap::new();
    for s in &filtered_std {
        let k1 = norm_stunde(&s.stunde, "");
        let k2 = norm_stunde("", &s.start);
        if !k1.is_empty() {
            std_by_key.entry(k1).or_insert_with(|| s.clone());
        }
        if !k2.is_empty() {
            std_by_key.entry(k2).or_insert_with(|| s.clone());
        }
    }

    let mut combined: Vec<StandardPlanSlot> = if let Some(live_slots) = live.filter(|v| !v.is_empty()) {
        live_slots
            .iter()
            .filter_map(|s| {
                let mut copy = s.clone();
                let raw_fach = copy.fach.trim().to_string();
                let cancelled = is_cancelled_slot(&copy);

                // Echten Kursnamen ermitteln (aus <Fa>, Infotext oder Standard-Plan)
                let resolved_fach = if !raw_fach.is_empty() && raw_fach != "---" {
                    Some(raw_fach)
                } else if let Some(from_info) = copy.info.as_deref().and_then(extract_course_from_info) {
                    Some(from_info)
                } else {
                    std_by_key
                        .get(&norm_stunde(&copy.stunde, ""))
                        .or_else(|| std_by_key.get(&norm_stunde("", &copy.start)))
                        .map(|st| st.fach.clone())
                };

                if let Some(ref rf) = resolved_fach {
                    if hidden.contains(rf.trim()) {
                        return None;
                    }
                    copy.fach = rf.clone();
                } else if !cancelled {
                    return None;
                }

                if cancelled {
                    if let Some(st) = std_by_key
                        .get(&norm_stunde(&copy.stunde, ""))
                        .or_else(|| std_by_key.get(&norm_stunde("", &copy.start)))
                    {
                        if copy.raum.is_empty() {
                            copy.raum = st.raum.clone();
                        }
                        if copy.start.is_empty() {
                            copy.start = st.start.clone();
                        }
                        if copy.ende.is_empty() {
                            copy.ende = st.ende.clone();
                        }
                    }
                    if copy.info.is_none() {
                        copy.info = Some("Entfällt".to_string());
                    }
                }
                Some(copy)
            })
            .collect()
    } else {
        filtered_std.clone()
    };

    // Bei Live-Tagen: fehlende reguläre Stunden (z.B. 1./2. oder 7./8. Std) als Ausfall nachtragen!
    if live.filter(|v| !v.is_empty()).is_some() {
        let mut live_keys: HashSet<String> = HashSet::new();
        for s in &combined {
            let k1 = norm_stunde(&s.stunde, "");
            let k2 = norm_stunde("", &s.start);
            if !k1.is_empty() {
                live_keys.insert(k1);
            }
            if !k2.is_empty() {
                live_keys.insert(k2);
            }
        }

        for st in &filtered_std {
            let k1 = norm_stunde(&st.stunde, "");
            let k2 = norm_stunde("", &st.start);
            if (!k1.is_empty() && live_keys.contains(&k1))
                || (!k2.is_empty() && live_keys.contains(&k2))
            {
                continue;
            }
            let mut cancelled_copy = st.clone();
            cancelled_copy.info = Some("Entfällt".to_string());
            cancelled_copy.geaendert = Some(true);
            combined.push(cancelled_copy);
        }
    }

    // Pro Stunden-Slot strikt auf 1 Eintrag reduzieren (aktiv schlägt Ausfall!)
    let mut by_slot: BTreeMap<String, Vec<StandardPlanSlot>> = BTreeMap::new();
    for s in combined {
        let key = {
            let k1 = norm_stunde(&s.stunde, "");
            if !k1.is_empty() {
                k1
            } else {
                norm_stunde("", &s.start)
            }
        };
        by_slot.entry(key).or_default().push(s);
    }

    let mut result: Vec<StandardPlanSlot> = Vec::new();
    for group in by_slot.into_values() {
        if let Some(active) = group.iter().find(|s| !is_cancelled_slot(s)) {
            result.push(active.clone());
        } else if let Some(named_cancel) = group
            .iter()
            .find(|s| !s.fach.trim().is_empty() && s.fach.trim() != "---")
        {
            result.push(named_cancel.clone());
        } else if let Some(first) = group.first() {
            result.push(first.clone());
        }
    }

    result.sort_by(|a, b| {
        time_to_minutes(&a.start)
            .cmp(&time_to_minutes(&b.start))
            .then_with(|| {
                a.stunde
                    .parse::<u32>()
                    .unwrap_or(99)
                    .cmp(&b.stunde.parse::<u32>().unwrap_or(99))
            })
    });

    // Überlappende Zeitfenster strikt entfernen → 100% volle Breite im Google Kalender!
    let mut non_overlapping: Vec<StandardPlanSlot> = Vec::new();
    let mut max_end = 0u32;
    for s in result {
        let st_m = time_to_minutes(&s.start);
        let en_m = time_to_minutes(&s.ende);
        if st_m >= max_end && en_m > st_m {
            max_end = en_m;
            non_overlapping.push(s);
        }
    }
    non_overlapping
}

/// Ergänzt fehlende Kurse/Stunden im Standard-Plan automatisch aus den bereits gespeicherten Live-Tagen
/// (z.B. MA1 Mo/Di 1–2, if1 Mi 7–8 & Do 1, if2 Di 7–8 & Fr 6, SK1 Fr 4), selbst wenn der gespeicherte
/// Standard-Plan noch aus einer älteren Version stammt!
fn enrich_standard_plan_from_live_days(
    standard_plan: &BTreeMap<String, Vec<StandardPlanSlot>>,
    live_days: &BTreeMap<String, Vec<StandardPlanSlot>>,
) -> BTreeMap<String, Vec<StandardPlanSlot>> {
    let mut enriched = standard_plan.clone();
    let mut existing: HashSet<(u32, String, String)> = HashSet::new();

    for (wd_str, slots) in &enriched {
        let Ok(wd) = wd_str.parse::<u32>() else { continue };
        for s in slots {
            let f = s.fach.trim().to_lowercase();
            if f.is_empty() || f == "---" {
                continue;
            }
            existing.insert((wd, norm_stunde(&s.stunde, &s.start), f));
        }
    }

    for (iso, slots) in live_days {
        let Ok(date) = NaiveDate::parse_from_str(iso.trim(), "%Y-%m-%d") else {
            continue;
        };
        let wd = date.weekday().num_days_from_monday();
        if wd > 4 {
            continue;
        }
        let target = enriched.entry(wd.to_string()).or_default();
        for s in slots {
            let raw_fach = s.fach.trim();
            let resolved = if !raw_fach.is_empty() && raw_fach != "---" {
                Some(raw_fach.to_string())
            } else {
                s.info.as_deref().and_then(extract_course_from_info)
            };
            let Some(fach_name) = resolved else {
                continue;
            };
            let st_key = norm_stunde(&s.stunde, &s.start);
            let sig = (wd, st_key, fach_name.to_lowercase());
            if existing.insert(sig) {
                let mut clean = s.clone();
                clean.fach = fach_name;
                clean.info = None;
                clean.geaendert = None;
                target.push(clean);
            }
        }
    }

    for slots in enriched.values_mut() {
        slots.sort_by(|a, b| {
            time_to_minutes(&a.start)
                .cmp(&time_to_minutes(&b.start))
                .then_with(|| {
                    a.stunde
                        .parse::<u32>()
                        .unwrap_or(99)
                        .cmp(&b.stunde.parse::<u32>().unwrap_or(99))
                })
                .then_with(|| a.fach.to_lowercase().cmp(&b.fach.to_lowercase()))
        });
    }

    enriched
}

/// Synchronisiert Schule, Klausuren/Tests und Erinnerungen **diff-basiert & parallel**:
/// - Unveränderte Events werden übersprungen (0 HTTP-Aufrufe -> blitzschnell, kein Flackern!).
/// - Geänderte Events werden per PATCH aktualisiert (nie wieder doppelte Fächer!).
/// - Doppelte oder veraltete Events werden automatisch bereinigt.
pub async fn sync_calendar_categories(
    app: &AppHandle,
    standard_plan: BTreeMap<String, Vec<StandardPlanSlot>>,
    live_days: BTreeMap<String, Vec<StandardPlanSlot>>,
    hidden_courses: Vec<String>,
    holidays: Vec<HolidayEntry>,
    termine: Vec<CalendarTermin>,
    only_dates: Option<Vec<String>>,
    google_colors: HashMap<String, String>,
) -> Result<CalendarSyncResult, String> {
    let _guard = sync_lock().lock().await;

    let standard_plan = enrich_standard_plan_from_live_days(&standard_plan, &live_days);
    let token = get_valid_access_token(app).await?;
    let client = http_client();

    let today = Local::now().date_naive();
    let week_monday = today - Duration::days(today.weekday().num_days_from_monday() as i64);
    let mut end_date = today + Duration::days(7);

    for t in &termine {
        if let Ok(d) = NaiveDate::parse_from_str(t.datum.trim(), "%Y-%m-%d") {
            if d > end_date {
                end_date = d;
            }
        }
        if let Some(ref end_s) = t.end_datum {
            if let Ok(ed) = NaiveDate::parse_from_str(end_s.trim(), "%Y-%m-%d") {
                if ed > end_date {
                    end_date = ed;
                }
            }
        }
    }

    let max_end = today + Duration::days(180);
    if end_date > max_end {
        end_date = max_end;
    }

    let (cal_school, cal_exams, cal_reminders) = get_cached_calendars(client, &token).await?;

    let target_days: Vec<NaiveDate> = if let Some(ref iso_list) = only_dates {
        let mut parsed: Vec<NaiveDate> = iso_list
            .iter()
            .filter_map(|s| NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").ok())
            .collect();
        parsed.sort();
        parsed.dedup();
        parsed
    } else {
        let mut days = Vec::new();
        let mut curr = week_monday;
        while curr <= end_date {
            days.push(curr);
            curr += Duration::days(1);
        }
        days
    };

    if target_days.is_empty() {
        return Ok(CalendarSyncResult {
            ok: true,
            message: "Keine Tage zu aktualisieren.".to_string(),
            until_date: end_date.format("%Y-%m-%d").to_string(),
            school_count: 0,
            exam_count: 0,
            reminder_count: 0,
            created_count: 0,
            updated_count: 0,
            deleted_count: 0,
            unchanged_count: 0,
            event_id_map: HashMap::new(),
        });
    }

    let clear_start = *target_days.first().unwrap();
    let clear_end = *target_days.last().unwrap();
    let (time_min, time_max) = local_day_bounds_rfc3339(clear_start, clear_end);

    // Alle 3 Kalender PARALLEL abfragen!
    let (ex_school, ex_exams, ex_reminders) = tokio::try_join!(
        list_events_in_range(client, &token, &cal_school, &time_min, &time_max, None),
        list_events_in_range(client, &token, &cal_exams, &time_min, &time_max, None),
        list_events_in_range(client, &token, &cal_reminders, &time_min, &time_max, None)
    )?;

    if only_dates.is_none() {
        clear_legacy_primary_once(client, &token, &time_min, &time_max).await;
    }

    let hidden: HashSet<String> = hidden_courses.into_iter().collect();
    let target_iso_set: HashSet<String> = target_days
        .iter()
        .map(|d| d.format("%Y-%m-%d").to_string())
        .collect();

    // WICHTIG bei nicht-zusammenhängenden only_dates (z.B. Drag & Drop von Jan 5 -> Jan 12):
    // Nur Events im Ist-Zustand berücksichtigen, die tatsächlich auf einem Zieltag liegen –
    // sonst würden dazwischenliegende Tage (Jan 6..11) versehentlich gelöscht!
    let overlaps_target_days = |ev: &ExistingEvent| -> bool {
        let ev_start = ev.start_key.get(..10).unwrap_or("");
        let ev_end_raw = ev.end_key.get(..10).unwrap_or(ev_start);
        if ev_start.is_empty() {
            return false;
        }
        if ev.is_all_day {
            if let (Ok(sd), Ok(ed)) = (
                NaiveDate::parse_from_str(ev_start, "%Y-%m-%d"),
                NaiveDate::parse_from_str(ev_end_raw, "%Y-%m-%d"),
            ) {
                let last_incl = (ed - Duration::days(1)).max(sd);
                return target_days.iter().any(|td| *td >= sd && *td <= last_incl);
            }
        }
        target_iso_set.contains(ev_start)
    };
    let ex_school: Vec<ExistingEvent> = ex_school
        .into_iter()
        .filter(|e| overlaps_target_days(e))
        .collect();
    let ex_exams: Vec<ExistingEvent> = ex_exams
        .into_iter()
        .filter(|e| overlaps_target_days(e))
        .collect();
    let ex_reminders: Vec<ExistingEvent> = ex_reminders
        .into_iter()
        .filter(|e| overlaps_target_days(e))
        .collect();

    let mut desired_school: Vec<DesiredEvent> = Vec::new();
    let mut desired_exams: Vec<DesiredEvent> = Vec::new();
    let mut desired_reminders: Vec<DesiredEvent> = Vec::new();
    let mut school_count = 0usize;
    let mut exam_count = 0usize;
    let mut reminder_count = 0usize;

    let color_school = resolve_event_color(&google_colors, "school", "10").to_string();
    let color_break = resolve_event_color(&google_colors, "break", "8").to_string();
    let color_cancelled = resolve_event_color(&google_colors, "cancelled", "11").to_string();

    // Option A (Ersetzen / Zusammenführen): Überlappende zeitliche Termine pro Tag sammeln,
    // damit die normale Schulstunde durch einen einzigen vollbreiten Termin ersetzt wird.
    let mut merged_lesson_meta: HashMap<u64, (String, String, String)> = HashMap::new();
    let timed_termine_by_date: HashMap<String, Vec<(u64, u32, u32)>> = {
        let mut map: HashMap<String, Vec<(u64, u32, u32)>> = HashMap::new();
        for t in &termine {
            if t.google_id != "Google Sync" {
                continue;
            }
            if let Some(ref end_s) = t.end_datum {
                if !end_s.trim().is_empty() && end_s.trim() > t.datum.trim() {
                    continue;
                }
            }
            if let (Some(s_t), Some(e_t)) = (norm_hhmm(&t.start), norm_hhmm(&t.ende)) {
                let s_m = time_to_minutes(&s_t);
                let e_m = time_to_minutes(&e_t);
                if e_m > s_m {
                    map.entry(t.datum.trim().to_string())
                        .or_default()
                        .push((t.id, s_m, e_m));
                }
            }
        }
        map
    };

    // 1. Stundenplan (volle Spaltenbreite, keine kurzen Wechselpausen als eigene Events!)
    for curr in &target_days {
        let wd = curr.weekday().num_days_from_monday();
        let iso = curr.format("%Y-%m-%d").to_string();
        if wd > 4 || is_holiday(&iso, &holidays) {
            continue;
        }

        let std_slots = standard_plan
            .get(&wd.to_string())
            .map(|v| v.as_slice())
            .unwrap_or(&[]);
        let merged = merge_and_dedupe_day(live_days.get(&iso), std_slots, &hidden);

        for idx in 0..merged.len() {
            let s = &merged[idx];
            if s.start.is_empty() || s.ende.is_empty() {
                continue;
            }
            let start_min = time_to_minutes(&s.start);
            let end_min = time_to_minutes(&s.ende);

            let mut short_break_note: Option<String> = None;
            let mut long_break_desired: Option<DesiredEvent> = None;
            if let Some(next_s) = merged.get(idx + 1) {
                if !next_s.start.is_empty() {
                    let next_start_min = time_to_minutes(&next_s.start);
                    if next_start_min > end_min {
                        let gap = next_start_min - end_min;
                        if gap >= 20 {
                            let label = if gap >= 35 { "Freistunde" } else { "Pause" };
                            let brk_summary = format!("{label} ({gap} Min.)");
                            let brk_start_key = format!("{iso}T{}", s.ende);
                            let brk_end_key = format!("{iso}T{}", next_s.start);
                            let brk_key = format!("break:{iso}:{}-{}", s.ende, next_s.start);
                            let brk_hash = compute_event_hash(
                                &brk_summary,
                                "",
                                "",
                                &brk_start_key,
                                &brk_end_key,
                                &color_break,
                                None,
                            );
                            long_break_desired = Some(DesiredEvent {
                                sync_key: brk_key.clone(),
                                sync_hash: brk_hash.clone(),
                                start_key: brk_start_key,
                                termin_id: None,
                                body: serde_json::json!({
                                    "summary": brk_summary,
                                    "location": "",
                                    "description": "",
                                    "start": { "dateTime": format!("{iso}T{}:00", s.ende), "timeZone": "Europe/Berlin" },
                                    "end": { "dateTime": format!("{iso}T{}:00", next_s.start), "timeZone": "Europe/Berlin" },
                                    "colorId": color_break,
                                    "extendedProperties": { "private": { "source": "schulplaner_auto", "category": "break", "syncKey": brk_key, "syncHash": brk_hash } },
                                    "reminders": { "useDefault": false, "overrides": [] }
                                }),
                            });
                        } else if gap >= 5 {
                            short_break_note = Some(format!(
                                "Danach: Pause ({gap} Min., {}–{})",
                                s.ende, next_s.start
                            ));
                        }
                    }
                }
            }

            // Option A: Liegt in genau dieser Stunde ein eigener synchronisierter Termin
            // (z. B. Referat, Klausur, Test), lassen wir die normale Schulstunde weg,
            // damit der Termin 100 % volle Breite bekommt und nichts 50/50 gequetscht wird!
            let overlapping_ids: Vec<u64> = timed_termine_by_date
                .get(&iso)
                .map(|list| {
                    list.iter()
                        .filter(|(_, ts, te)| *ts < end_min && *te > start_min)
                        .map(|(tid, _, _)| *tid)
                        .collect()
                })
                .unwrap_or_default();
            if !overlapping_ids.is_empty() {
                for tid in overlapping_ids {
                    merged_lesson_meta
                        .entry(tid)
                        .or_insert_with(|| (s.stunde.clone(), s.raum.clone(), s.lehrer.clone()));
                }
                if let Some(brk_d) = long_break_desired {
                    desired_school.push(brk_d);
                }
                continue;
            }

            let cancelled = is_cancelled_slot(s);
            let nice_name = format_course_nice(&s.fach);
            let title_name = if nice_name.is_empty() || nice_name == "---" {
                "Stunde".to_string()
            } else {
                nice_name
            };
            let is_self_study = s
                .info
                .as_deref()
                .unwrap_or("")
                .to_lowercase()
                .contains("selbst");

            let summary = if cancelled {
                if is_self_study {
                    format!("{}. {title_name} (Selbstaufgaben)", s.stunde)
                } else {
                    format!("{}. {title_name} (Ausfall)", s.stunde)
                }
            } else {
                format!("{}. {title_name}", s.stunde)
            };

            let mut desc = String::new();
            if !s.lehrer.is_empty() && !cancelled {
                desc.push_str(&format!("Lehrer: {}", s.lehrer));
            }
            if let Some(info) = s.info.as_deref() {
                if !info.is_empty() {
                    if !desc.is_empty() {
                        desc.push('\n');
                    }
                    desc.push_str(info);
                }
            }
            if let Some(brk) = short_break_note {
                if !desc.is_empty() {
                    desc.push('\n');
                }
                desc.push_str(&brk);
            }

            let location = if s.raum.is_empty() || cancelled {
                String::new()
            } else {
                format!("Raum {}", s.raum)
            };
            let color_id = if cancelled {
                color_cancelled.as_str()
            } else {
                color_school.as_str()
            };
            let start_key = format!("{iso}T{}", s.start);
            let end_key = format!("{iso}T{}", s.ende);
            let sync_key = format!("school:{iso}:{}", s.stunde.trim());
            let sync_hash = compute_event_hash(
                &summary,
                &location,
                &desc,
                &start_key,
                &end_key,
                color_id,
                None,
            );

            let body = serde_json::json!({
                "summary": summary,
                "location": location,
                "description": desc,
                "colorId": color_id,
                "start": { "dateTime": format!("{iso}T{}:00", s.start), "timeZone": "Europe/Berlin" },
                "end": { "dateTime": format!("{iso}T{}:00", s.ende), "timeZone": "Europe/Berlin" },
                "extendedProperties": {
                    "private": {
                        "source": "schulplaner_auto",
                        "category": if cancelled { "cancelled" } else { "school" },
                        "syncKey": sync_key,
                        "syncHash": sync_hash
                    }
                },
                "reminders": { "useDefault": false, "overrides": [] }
            });

            desired_school.push(DesiredEvent {
                sync_key,
                sync_hash,
                start_key,
                termin_id: None,
                body,
            });
            school_count += 1;

            if let Some(brk_d) = long_break_desired {
                desired_school.push(brk_d);
            }
        }
    }

    // 2. Klausuren/Tests & Erinnerungen
    for t in &termine {
        if t.google_id != "Google Sync" {
            continue;
        }
        let Ok(d) = NaiveDate::parse_from_str(t.datum.trim(), "%Y-%m-%d") else {
            continue;
        };

        let hits_target = if let Some(ref end_s) = t.end_datum {
            if let Ok(ed) = NaiveDate::parse_from_str(end_s.trim(), "%Y-%m-%d") {
                target_days.iter().any(|td| *td >= d && *td <= ed)
            } else {
                target_iso_set.contains(t.datum.trim())
            }
        } else {
            target_iso_set.contains(t.datum.trim())
        };
        if !hits_target {
            continue;
        }

        let is_exam = is_exam_type(&t.typ);
        let nice_termin_fach = format_course_nice(&t.fach);
        let has_fach = !nice_termin_fach.is_empty()
            && nice_termin_fach != "Allgemein"
            && nice_termin_fach != "Pause"
            && nice_termin_fach != "Freistunde";

        let merged_meta = merged_lesson_meta.get(&t.id);
        let summary = if let Some((stunde_nr, _, _)) = merged_meta {
            // Option A vollbreiter kombinierter Titel: "6. Geschichte · Referat: Weimarer Republik"
            let st_prefix = if stunde_nr.trim().is_empty() {
                String::new()
            } else {
                format!("{}. ", stunde_nr.trim())
            };
            if has_fach {
                format!("{st_prefix}{nice_termin_fach} · {}: {}", t.typ, t.titel)
            } else {
                format!("{st_prefix}{}: {}", t.typ, t.titel)
            }
        } else if has_fach {
            format!("[{}] {}: {}", t.typ, nice_termin_fach, t.titel)
        } else {
            format!("[{}] {}", t.typ, t.titel)
        };

        let raw_room = if !t.raum.is_empty() {
            t.raum.as_str()
        } else {
            merged_meta.map(|(_, r, _)| r.as_str()).unwrap_or("")
        };
        let location = if raw_room.is_empty() {
            String::new()
        } else {
            format!("Raum {raw_room}")
        };

        let mut desc = t.notiz.clone().unwrap_or_default();
        if let Some((_, _, lehrer)) = merged_meta {
            if !lehrer.trim().is_empty() && !desc.contains("Lehrer:") {
                if !desc.is_empty() {
                    desc.push('\n');
                }
                desc.push_str(&format!("Lehrer: {}", lehrer.trim()));
            }
        }
        if !t.stunde.is_empty() {
            if !desc.is_empty() {
                desc.push('\n');
            }
            desc.push_str(&format!("Stunde: {}", t.stunde));
        }

        let termin_color = resolve_event_color(
            &google_colors,
            &t.typ,
            default_color_for_typ(&t.typ),
        );

        let valid_timed = match (norm_hhmm(&t.start), norm_hhmm(&t.ende)) {
            (Some(s_t), Some(e_t)) if e_t > s_t => Some((s_t, e_t)),
            _ => None,
        };

        let (start_json, end_json, start_key, end_key) = if let Some(ref end_s) = t.end_datum {
            if let Ok(end_d) = NaiveDate::parse_from_str(end_s.trim(), "%Y-%m-%d") {
                if end_d > d {
                    let exclusive_end = (end_d + Duration::days(1)).format("%Y-%m-%d").to_string();
                    (
                        serde_json::json!({ "date": t.datum }),
                        serde_json::json!({ "date": exclusive_end }),
                        t.datum.clone(),
                        exclusive_end,
                    )
                } else if let Some((s_t, e_t)) = valid_timed.clone() {
                    (
                        serde_json::json!({ "dateTime": format!("{}T{s_t}:00", t.datum), "timeZone": "Europe/Berlin" }),
                        serde_json::json!({ "dateTime": format!("{}T{e_t}:00", t.datum), "timeZone": "Europe/Berlin" }),
                        format!("{}T{s_t}", t.datum),
                        format!("{}T{e_t}", t.datum),
                    )
                } else {
                    let exclusive_end = (d + Duration::days(1)).format("%Y-%m-%d").to_string();
                    (
                        serde_json::json!({ "date": t.datum }),
                        serde_json::json!({ "date": exclusive_end }),
                        t.datum.clone(),
                        exclusive_end,
                    )
                }
            } else {
                let exclusive_end = (d + Duration::days(1)).format("%Y-%m-%d").to_string();
                (
                    serde_json::json!({ "date": t.datum }),
                    serde_json::json!({ "date": exclusive_end }),
                    t.datum.clone(),
                    exclusive_end,
                )
            }
        } else if let Some((s_t, e_t)) = valid_timed {
            (
                serde_json::json!({ "dateTime": format!("{}T{s_t}:00", t.datum), "timeZone": "Europe/Berlin" }),
                serde_json::json!({ "dateTime": format!("{}T{e_t}:00", t.datum), "timeZone": "Europe/Berlin" }),
                format!("{}T{s_t}", t.datum),
                format!("{}T{e_t}", t.datum),
            )
        } else {
            let exclusive_end = (d + Duration::days(1)).format("%Y-%m-%d").to_string();
            (
                serde_json::json!({ "date": t.datum }),
                serde_json::json!({ "date": exclusive_end }),
                t.datum.clone(),
                exclusive_end,
            )
        };

        let rem_mins = reminder_minutes_from_code(t.erinnerung.as_deref());
        let sync_key = format!("termin:{}", t.id);
        let sync_hash = compute_event_hash(
            &summary,
            &location,
            &desc,
            &start_key,
            &end_key,
            termin_color,
            rem_mins,
        );

        let body = serde_json::json!({
            "summary": summary,
            "location": location,
            "description": desc,
            "colorId": termin_color,
            "start": start_json,
            "end": end_json,
            "extendedProperties": {
                "private": {
                    "source": "schulplaner_auto",
                    "category": if is_exam { "exam" } else { "reminder" },
                    "terminId": t.id.to_string(),
                    "syncKey": sync_key,
                    "syncHash": sync_hash
                }
            },
            "reminders": reminder_json(t.erinnerung.as_deref())
        });

        let item = DesiredEvent {
            sync_key,
            sync_hash,
            start_key,
            termin_id: Some(t.id),
            body,
        };
        if is_exam {
            desired_exams.push(item);
            exam_count += 1;
        } else {
            desired_reminders.push(item);
            reminder_count += 1;
        }
    }

    // Sicherheits-Schutz für Multi-Device: Wenn dieses Gerät (z.B. frisches Handy) noch keinen
    // eigenen Stundenplan hat, darf es den Google-Schulkalender vom PC NIEMALS leeren!
    let has_local_schedule = !standard_plan.is_empty() || !live_days.is_empty();
    let r_school = if has_local_schedule {
        let diff_school = plan_calendar_diff(&ex_school, &desired_school, true);
        apply_diff_plan(client, &token, &cal_school, diff_school).await?
    } else {
        (0, 0, 0, ex_school.len(), HashMap::new())
    };
    let diff_exams = plan_calendar_diff(&ex_exams, &desired_exams, false);
    let diff_reminders = plan_calendar_diff(&ex_reminders, &desired_reminders, false);

    let r_exams = apply_diff_plan(client, &token, &cal_exams, diff_exams).await?;
    let r_rem = apply_diff_plan(client, &token, &cal_reminders, diff_reminders).await?;

    let created_count = r_school.0 + r_exams.0 + r_rem.0;
    let updated_count = r_school.1 + r_exams.1 + r_rem.1;
    let deleted_count = r_school.2 + r_exams.2 + r_rem.2;
    let unchanged_count = r_school.3 + r_exams.3 + r_rem.3;

    let mut event_id_map = HashMap::new();
    event_id_map.extend(r_exams.4);
    event_id_map.extend(r_rem.4);

    let msg = if created_count == 0 && updated_count == 0 && deleted_count == 0 {
        format!("Google Kalender ist bereits aktuell ({unchanged_count} unverändert).")
    } else if only_dates.is_some() {
        format!("Tag aktualisiert (+{created_count} / ~{updated_count} / -{deleted_count}).")
    } else {
        format!(
            "Bis {} synchronisiert (+{created_count} / ~{updated_count} / -{deleted_count}, {unchanged_count} unverändert).",
            clear_end.format("%d.%m.%Y")
        )
    };

    Ok(CalendarSyncResult {
        ok: true,
        message: msg,
        until_date: clear_end.format("%Y-%m-%d").to_string(),
        school_count,
        exam_count,
        reminder_count,
        created_count,
        updated_count,
        deleted_count,
        unchanged_count,
        event_id_map,
    })
}

/// Parst einen Stundenplan-Eintrag aus `planer. · Schule` zurück in einen `StandardPlanSlot`,
/// damit Zweitgeräte (z.B. Android) den Stundenplan direkt aus Google Kalender übernehmen können!
fn parse_school_event_to_slot(ev: &ExistingEvent) -> Option<(String, StandardPlanSlot)> {
    if ev.is_all_day || ev.start_key.len() < 16 || ev.end_key.len() < 16 {
        return None;
    }
    let summary = ev.summary.trim();
    if summary.starts_with("Pause ") || summary.starts_with("Freistunde ") {
        return None;
    }
    let date_iso = ev.start_key[..10].to_string();
    let start = ev.start_key[11..16].to_string();
    let ende = ev.end_key[11..16].to_string();

    let (stunde, rest) = if let Some((num, after)) = summary.split_once('.') {
        (num.trim().to_string(), after.trim().to_string())
    } else {
        (String::new(), summary.to_string())
    };

    let is_self_study = rest.contains("(Selbstaufgaben)");
    let is_cancelled = is_self_study || rest.contains("(Ausfall)");
    let fach = rest
        .replace("(Selbstaufgaben)", "")
        .replace("(Ausfall)", "")
        .trim()
        .to_string();

    let raum = ev
        .location
        .trim()
        .strip_prefix("Raum ")
        .unwrap_or(ev.location.trim())
        .to_string();

    let mut lehrer = String::new();
    let mut info_lines: Vec<String> = Vec::new();
    for line in ev.description.lines() {
        let lt = line.trim();
        if let Some(l) = lt.strip_prefix("Lehrer:") {
            lehrer = l.trim().to_string();
        } else if !lt.is_empty() && !lt.starts_with("Danach:") {
            info_lines.push(lt.to_string());
        }
    }
    let info = if !info_lines.is_empty() {
        Some(info_lines.join(" "))
    } else if is_self_study {
        Some("Selbstaufgaben".to_string())
    } else if is_cancelled {
        Some("Entfällt".to_string())
    } else {
        None
    };

    Some((
        date_iso,
        StandardPlanSlot {
            stunde,
            start,
            ende,
            fach,
            raum,
            lehrer,
            info,
            geaendert: if is_cancelled { Some(true) } else { None },
        },
    ))
}

/// 2-Wege-Sync (PULL Google Kalender -> App):
/// - Funktioniert sowohl für direkte Änderungen in Google Kalender als auch für Zweitgeräte (z.B. Android):
///   zieht **alle** Termine (`Klausuren & Tests`, `Erinnerungen`) UND den Stundenplan (`planer. · Schule`)!
pub async fn pull_calendar_changes(
    app: &AppHandle,
    local_termine: Vec<CalendarTermin>,
) -> Result<CalendarPullResult, String> {
    let _guard = sync_lock().lock().await;

    let token = get_valid_access_token(app).await?;
    let client = http_client();
    let (cal_school, cal_exams, cal_reminders) = get_cached_calendars(client, &token).await?;

    let today = Local::now().date_naive();
    let pull_start = today - Duration::days(7);
    let pull_end = today + Duration::days(180);
    let (time_min, time_max) = local_day_bounds_rfc3339(pull_start, pull_end);

    let (ev_school, ev_exams, ev_reminders) = tokio::try_join!(
        list_events_in_range(client, &token, &cal_school, &time_min, &time_max, None),
        list_events_in_range(client, &token, &cal_exams, &time_min, &time_max, None),
        list_events_in_range(client, &token, &cal_reminders, &time_min, &time_max, None)
    )?;

    // Stundenplan-Tage aus `planer. · Schule` rekonstruieren (für Zweitgeräte wie Android!)
    let mut pulled_live_days: BTreeMap<String, Vec<StandardPlanSlot>> = BTreeMap::new();
    for ev in &ev_school {
        if let Some((date_iso, slot)) = parse_school_event_to_slot(ev) {
            pulled_live_days.entry(date_iso).or_default().push(slot);
        }
    }
    for slots in pulled_live_days.values_mut() {
        slots.sort_by(|a, b| {
            time_to_minutes(&a.start)
                .cmp(&time_to_minutes(&b.start))
                .then_with(|| {
                    a.stunde
                        .parse::<u32>()
                        .unwrap_or(99)
                        .cmp(&b.stunde.parse::<u32>().unwrap_or(99))
                })
        });
    }

    let local_by_id: HashMap<u64, CalendarTermin> =
        local_termine.iter().map(|t| (t.id, t.clone())).collect();
    let local_by_ev_id: HashMap<String, CalendarTermin> = local_termine
        .iter()
        .filter_map(|t| t.google_event_id.as_ref().map(|eid| (eid.clone(), t.clone())))
        .collect();

    let mut seen_local_ids: HashSet<u64> = HashSet::new();
    let mut seen_imported_ids: HashSet<u64> = HashSet::new();
    let mut updated_termine: Vec<CalendarTermin> = Vec::new();
    let mut added_termine: Vec<CalendarTermin> = Vec::new();
    let mut confirmed_event_ids: HashMap<String, String> = HashMap::new();
    let mut next_temp_id = (chrono::Utc::now().timestamp_millis() as u64).max(1_000_000);

    let combined: Vec<(ExistingEvent, &str)> = ev_exams
        .into_iter()
        .map(|e| (e, "Klausur"))
        .chain(ev_reminders.into_iter().map(|e| (e, "Erinnerung")))
        .collect();

    for (ev, default_typ) in combined {
        let matched = ev
            .termin_id
            .and_then(|id| local_by_id.get(&id))
            .or_else(|| local_by_ev_id.get(&ev.id));

        if let Some(loc) = matched {
            seen_local_ids.insert(loc.id);
            confirmed_event_ids.insert(loc.id.to_string(), ev.id.clone());

            let current_hash = compute_event_hash(
                &ev.summary,
                &ev.location,
                &ev.description,
                &ev.start_key,
                &ev.end_key,
                "",
                ev.reminder_minutes,
            );
            // Echo-Schutz: Wenn Google exakt unseren zuletzt geschriebenen Hash hat -> keine Änderung!
            if !ev.sync_hash.is_empty() && ev.sync_hash == current_hash {
                continue;
            }

            let (typ, fach, titel) = parse_google_summary(&ev.summary, default_typ);
            let (parsed_stunde, notiz) = parse_google_description(&ev.description);
            let (datum, end_datum, start, ende) = if ev.is_all_day {
                let s_date = NaiveDate::parse_from_str(&ev.start_key, "%Y-%m-%d").ok();
                let e_date = NaiveDate::parse_from_str(&ev.end_key, "%Y-%m-%d")
                    .ok()
                    .map(|d| d - Duration::days(1));
                let end_opt = match (s_date, e_date) {
                    (Some(sd), Some(ed)) if ed > sd => Some(ed.format("%Y-%m-%d").to_string()),
                    _ => None,
                };
                (ev.start_key.clone(), end_opt, String::new(), String::new())
            } else {
                let datum = ev.start_key.get(..10).unwrap_or(&loc.datum).to_string();
                let start = ev.start_key.get(11..16).unwrap_or("").to_string();
                let ende = ev.end_key.get(11..16).unwrap_or("").to_string();
                (datum, None, start, ende)
            };
            let raum = ev
                .location
                .trim()
                .strip_prefix("Raum ")
                .unwrap_or(ev.location.trim())
                .to_string();

            let mut updated = loc.clone();
            updated.titel = if titel.is_empty() { loc.titel.clone() } else { titel };
            updated.typ = typ;
            updated.fach = fach;
            updated.datum = datum;
            updated.end_datum = end_datum;
            updated.stunde = if parsed_stunde.is_empty() { loc.stunde.clone() } else { parsed_stunde };
            updated.start = start;
            updated.ende = ende;
            updated.raum = raum;
            updated.notiz = notiz;
            updated.erinnerung = Some(reminder_code_from_minutes(ev.reminder_minutes));
            updated.google_event_id = Some(ev.id.clone());
            updated_termine.push(updated);
        } else if !ev.summary.trim().is_empty() {
            // WICHTIG für Multi-Device (PC -> Android!):
            // Auch Events mit `source=schulplaner_auto` importieren, wenn sie auf diesem Gerät
            // noch nicht existieren! Dabei die originale `terminId` behalten -> 0 Duplikate!
            let (typ, fach, titel) = parse_google_summary(&ev.summary, default_typ);
            let (parsed_stunde, notiz) = parse_google_description(&ev.description);
            let (datum, end_datum, start, ende) = if ev.is_all_day {
                let s_date = NaiveDate::parse_from_str(&ev.start_key, "%Y-%m-%d").ok();
                let e_date = NaiveDate::parse_from_str(&ev.end_key, "%Y-%m-%d")
                    .ok()
                    .map(|d| d - Duration::days(1));
                let end_opt = match (s_date, e_date) {
                    (Some(sd), Some(ed)) if ed > sd => Some(ed.format("%Y-%m-%d").to_string()),
                    _ => None,
                };
                (ev.start_key.clone(), end_opt, String::new(), String::new())
            } else {
                let datum = ev.start_key.get(..10).unwrap_or("").to_string();
                let start = ev.start_key.get(11..16).unwrap_or("").to_string();
                let ende = ev.end_key.get(11..16).unwrap_or("").to_string();
                (datum, None, start, ende)
            };
            if datum.is_empty() {
                continue;
            }
            let raum = ev
                .location
                .trim()
                .strip_prefix("Raum ")
                .unwrap_or(ev.location.trim())
                .to_string();
            let chosen_id = match ev.termin_id {
                Some(tid) if !local_by_id.contains_key(&tid) && seen_imported_ids.insert(tid) => tid,
                _ => {
                    next_temp_id += 1;
                    next_temp_id
                }
            };
            added_termine.push(CalendarTermin {
                id: chosen_id,
                titel,
                datum,
                end_datum,
                stunde: parsed_stunde,
                start,
                ende,
                raum,
                typ: typ.clone(),
                fach,
                wichtig: is_exam_type(&typ),
                erinnerung: Some(reminder_code_from_minutes(ev.reminder_minutes)),
                notiz,
                google_id: "Google Sync".to_string(),
                google_event_id: Some(ev.id.clone()),
            });
        }
    }

    // Im Google Kalender gelöschte Termine erkennen (nur solche, die bereits einmal synchronisiert waren!)
    let mut deleted_ids: Vec<u64> = Vec::new();
    for loc in &local_termine {
        if loc.google_id != "Google Sync" || loc.google_event_id.is_none() {
            continue;
        }
        let Ok(d) = NaiveDate::parse_from_str(loc.datum.trim(), "%Y-%m-%d") else {
            continue;
        };
        if d >= pull_start && d <= pull_end && !seen_local_ids.contains(&loc.id) {
            deleted_ids.push(loc.id);
        }
    }

    let total_changes = updated_termine.len() + added_termine.len() + deleted_ids.len();
    let msg = if total_changes == 0 && pulled_live_days.is_empty() {
        "Keine neuen Änderungen aus Google Kalender.".to_string()
    } else {
        format!(
            "Aus Google geladen: +{} neu, ~{} geändert, -{} entfernt ({} Schultage).",
            added_termine.len(),
            updated_termine.len(),
            deleted_ids.len(),
            pulled_live_days.len()
        )
    };

    Ok(CalendarPullResult {
        ok: true,
        message: msg,
        updated_termine,
        added_termine,
        deleted_ids,
        confirmed_event_ids,
        pulled_live_days,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_slot(stunde: &str, start: &str, ende: &str, fach: &str, info: Option<&str>) -> StandardPlanSlot {
        StandardPlanSlot {
            stunde: stunde.to_string(),
            start: start.to_string(),
            ende: ende.to_string(),
            fach: fach.to_string(),
            raum: "101".to_string(),
            lehrer: "Test".to_string(),
            info: info.map(|s| s.to_string()),
            geaendert: None,
        }
    }

    #[test]
    fn enrich_recovers_cancelled_informatik_and_ma1() {
        let std_plan = BTreeMap::new();
        let mut live = BTreeMap::new();
        live.insert(
            "2026-12-22".to_string(),
            vec![
                mk_slot("1", "07:55", "08:40", "MA1", Some("selbst. (v), Aufgaben vom Fachlehrer")),
                mk_slot("7", "13:45", "14:30", "---", Some("if2 Frau Muster fällt aus")),
                mk_slot("8", "14:35", "15:20", "---", Some("if2 Frau Muster fällt aus")),
            ],
        );

        let enriched = enrich_standard_plan_from_live_days(&std_plan, &live);
        let tue = enriched.get("1").expect("Dienstag muss existieren");
        let names: Vec<&str> = tue.iter().map(|s| s.fach.as_str()).collect();
        assert_eq!(names, vec!["MA1", "if2", "if2"]);
    }

    #[test]
    fn merge_filters_hidden_cancelled_and_dedupes() {
        let hidden: HashSet<String> = ["et1".to_string()].into_iter().collect();
        let live = vec![
            mk_slot("7", "13:45", "14:30", "et1", Some("selbst. (v), Aufgaben vom Fachlehrer")),
            mk_slot("7", "13:45", "14:30", "---", Some("if2 Frau Muster fällt aus")),
        ];
        let merged = merge_and_dedupe_day(Some(&live), &[], &hidden);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].fach, "if2");
        assert!(is_cancelled_slot(&merged[0]));
    }

    #[test]
    fn diff_skips_unchanged_patches_changed_and_deletes_duplicates() {
        let existing = vec![
            ExistingEvent {
                id: "ev1".into(),
                summary: "1. Mathe".into(),
                location: "".into(),
                description: "".into(),
                start_key: "2027-01-05T07:55".into(),
                end_key: "2027-01-05T08:40".into(),
                is_all_day: false,
                color_id: "".into(),
                reminder_minutes: None,
                source: "schulplaner_auto".into(),
                sync_key: "school:2027-01-05:1".into(),
                sync_hash: "hash-same".into(),
                termin_id: None,
            },
            ExistingEvent {
                id: "ev1-dup".into(),
                summary: "1. Mathe".into(),
                location: "".into(),
                description: "".into(),
                start_key: "2027-01-05T07:55".into(),
                end_key: "2027-01-05T08:40".into(),
                is_all_day: false,
                color_id: "".into(),
                reminder_minutes: None,
                source: "schulplaner_auto".into(),
                sync_key: "school:2027-01-05:1".into(),
                sync_hash: "hash-same".into(),
                termin_id: None,
            },
            ExistingEvent {
                id: "ev2".into(),
                summary: "2. Mathe".into(),
                location: "".into(),
                description: "".into(),
                start_key: "2027-01-05T08:50".into(),
                end_key: "2027-01-05T09:35".into(),
                is_all_day: false,
                color_id: "".into(),
                reminder_minutes: None,
                source: "schulplaner_auto".into(),
                sync_key: "school:2027-01-05:2".into(),
                sync_hash: "hash-old".into(),
                termin_id: None,
            },
        ];
        let desired = vec![
            DesiredEvent {
                sync_key: "school:2027-01-05:1".into(),
                sync_hash: "hash-same".into(),
                start_key: "2027-01-05T07:55".into(),
                termin_id: None,
                body: serde_json::json!({}),
            },
            DesiredEvent {
                sync_key: "school:2027-01-05:2".into(),
                sync_hash: "hash-new".into(),
                start_key: "2027-01-05T08:50".into(),
                termin_id: None,
                body: serde_json::json!({}),
            },
            DesiredEvent {
                sync_key: "school:2027-01-05:3".into(),
                sync_hash: "hash-3".into(),
                start_key: "2027-01-05T09:55".into(),
                termin_id: None,
                body: serde_json::json!({}),
            },
        ];

        let diff = plan_calendar_diff(&existing, &desired, true);
        assert_eq!(diff.unchanged.len(), 1);
        assert_eq!(diff.to_update.len(), 1);
        assert_eq!(diff.to_create.len(), 1);
        assert_eq!(diff.to_delete, vec!["ev1-dup".to_string()]);
    }

    #[test]
    fn parse_summary_roundtrips_correctly() {
        let (typ, fach, titel) = parse_google_summary("[Klausur] Mathe: Analysis", "Erinnerung");
        assert_eq!(typ, "Klausur");
        assert_eq!(fach, "Mathe");
        assert_eq!(titel, "Analysis");
    }

    #[test]
    fn diff_moves_termin_inplace_without_touching_middle_days() {
        let target_days = vec![
            NaiveDate::from_ymd_opt(2027, 1, 5).unwrap(),
            NaiveDate::from_ymd_opt(2027, 1, 12).unwrap(),
        ];
        let target_iso_set: HashSet<String> = target_days
            .iter()
            .map(|d| d.format("%Y-%m-%d").to_string())
            .collect();
        let all_existing = vec![
            ExistingEvent {
                id: "ev-moved".into(),
                summary: "[Klausur] Mathe: Analysis".into(),
                location: "".into(),
                description: "".into(),
                start_key: "2027-01-05T08:00".into(),
                end_key: "2027-01-05T09:30".into(),
                is_all_day: false,
                color_id: "".into(),
                reminder_minutes: Some(1440),
                source: "schulplaner_auto".into(),
                sync_key: "termin:42".into(),
                sync_hash: "old-date-hash".into(),
                termin_id: Some(42),
            },
            ExistingEvent {
                id: "ev-middle-day".into(),
                summary: "[Test] Chemie".into(),
                location: "".into(),
                description: "".into(),
                start_key: "2027-01-08T10:00".into(),
                end_key: "2027-01-08T10:45".into(),
                is_all_day: false,
                color_id: "".into(),
                reminder_minutes: Some(1440),
                source: "schulplaner_auto".into(),
                sync_key: "termin:99".into(),
                sync_hash: "untouched".into(),
                termin_id: Some(99),
            },
        ];
        let filtered: Vec<ExistingEvent> = all_existing
            .into_iter()
            .filter(|e| target_iso_set.contains(e.start_key.get(..10).unwrap_or("")))
            .collect();
        let desired = vec![DesiredEvent {
            sync_key: "termin:42".into(),
            sync_hash: "new-date-hash".into(),
            start_key: "2027-01-12T08:00".into(),
            termin_id: Some(42),
            body: serde_json::json!({}),
        }];

        let diff = plan_calendar_diff(&filtered, &desired, false);
        assert_eq!(diff.to_create.len(), 0);
        assert_eq!(diff.to_update.len(), 1);
        assert_eq!(diff.to_delete.len(), 0);
        assert_eq!(diff.to_update[0].2, "ev-moved");
    }

    #[test]
    fn diff_migrates_legacy_events_inplace_and_detects_rate_limit() {
        let legacy = vec![ExistingEvent {
            id: "legacy-1".into(),
            summary: "1. Mathe".into(),
            location: "".into(),
            description: "".into(),
            start_key: "2027-01-05T07:55".into(),
            end_key: "2027-01-05T08:40".into(),
            is_all_day: false,
            color_id: "".into(),
            reminder_minutes: None,
            source: "schulplaner_auto".into(),
            sync_key: "".into(),
            sync_hash: "".into(),
            termin_id: None,
        }];
        let desired = vec![DesiredEvent {
            sync_key: "school:2027-01-05:1".into(),
            sync_hash: "new-hash".into(),
            start_key: "2027-01-05T07:55".into(),
            termin_id: None,
            body: serde_json::json!({}),
        }];

        let diff = plan_calendar_diff(&legacy, &desired, true);
        assert_eq!(diff.to_delete.len(), 0);
        assert_eq!(diff.to_create.len(), 0);
        assert_eq!(diff.to_update.len(), 1);
        assert_eq!(diff.to_update[0].2, "legacy-1");

        assert!(is_retryable_status(403, r#"{"reason":"rateLimitExceeded"}"#));
        assert!(is_retryable_status(429, ""));
        assert!(!is_retryable_status(403, r#"{"reason":"forbidden"}"#));
    }

    #[test]
    fn parses_school_events_back_to_slots_for_android() {
        let normal = ExistingEvent {
            id: "s1".into(),
            summary: "1. Mathe".into(),
            location: "Raum 215".into(),
            description: "Lehrer: Herr A\nDanach: Pause (10 Min., 08:40–08:50)".into(),
            start_key: "2027-01-05T07:55".into(),
            end_key: "2027-01-05T08:40".into(),
            is_all_day: false,
            color_id: "".into(),
            reminder_minutes: None,
            source: "schulplaner_auto".into(),
            sync_key: "school:2027-01-05:1".into(),
            sync_hash: "h1".into(),
            termin_id: None,
        };
        let (d, slot) = parse_school_event_to_slot(&normal).expect("Muss erkannt werden");
        assert_eq!(d, "2027-01-05");
        assert_eq!(slot.stunde, "1");
        assert_eq!(slot.fach, "Mathe");
        assert_eq!(slot.raum, "215");
        assert_eq!(slot.lehrer, "Herr A");
        assert!(slot.info.is_none());

        let cancel = ExistingEvent {
            summary: "7. Informatik (Ausfall)".into(),
            description: "if2 Frau Muster fällt aus".into(),
            location: "".into(),
            ..normal.clone()
        };
        let (_, cslot) = parse_school_event_to_slot(&cancel).expect("Ausfall muss erkannt werden");
        assert_eq!(cslot.fach, "Informatik");
        assert_eq!(cslot.geaendert, Some(true));

        let brk = ExistingEvent {
            summary: "Pause (20 Min.)".into(),
            ..normal
        };
        assert!(parse_school_event_to_slot(&brk).is_none());
    }

    #[test]
    fn diff_replaces_instead_of_patching_on_all_day_to_timed_switch() {
        let existing = vec![ExistingEvent {
            id: "ev_all_day".into(),
            summary: "[Klausur] Geschichte: Weimar".into(),
            description: "".into(),
            location: "".into(),
            start_key: "2027-01-12".into(),
            end_key: "2027-01-13".into(),
            is_all_day: true,
            color_id: "3".into(),
            source: "schulplaner_auto".into(),
            sync_key: "termin:42".into(),
            sync_hash: "oldhash".into(),
            termin_id: Some(42),
            reminder_minutes: None,
        }];
        let desired = vec![DesiredEvent {
            sync_key: "termin:42".into(),
            sync_hash: "newhash".into(),
            termin_id: Some(42),
            start_key: "2027-01-12T10:50".into(),
            body: serde_json::json!({
                "summary": "[Klausur] Geschichte: Weimar",
                "start": { "dateTime": "2027-01-12T10:50:00", "timeZone": "Europe/Berlin" },
                "end": { "dateTime": "2027-01-12T11:35:00", "timeZone": "Europe/Berlin" }
            }),
        }];

        let plan = plan_calendar_diff(&existing, &desired, false);
        assert!(plan.to_update.is_empty(), "Darf nicht PATCH zwischen date und dateTime nutzen!");
        assert_eq!(plan.to_delete, vec!["ev_all_day"]);
        assert_eq!(plan.to_create.len(), 1);
    }

    #[test]
    fn parse_option_a_summary_and_description_roundtrip() {
        let (typ, fach, titel) =
            parse_google_summary("6. Geschichte · Referat: Weimarer Republik", "Termin");
        assert_eq!(typ, "Referat");
        assert_eq!(fach, "Geschichte");
        assert_eq!(titel, "Weimarer Republik");

        let (typ2, fach2, titel2) =
            parse_google_summary("6. Erinnerung: Sekretariat abholen", "Erinnerung");
        assert_eq!(typ2, "Erinnerung");
        assert_eq!(fach2, "Allgemein");
        assert_eq!(titel2, "Sekretariat abholen");

        let (typ3, fach3, titel3) =
            parse_google_summary("[Klausur] Mathematik: Analysis", "Termin");
        assert_eq!(typ3, "Klausur");
        assert_eq!(fach3, "Mathematik");
        assert_eq!(titel3, "Analysis");

        let (stunde, notiz) =
            parse_google_description("Seiten 42-48\nLehrer: Müller\nStunde: 6");
        assert_eq!(stunde, "6");
        assert_eq!(notiz.as_deref(), Some("Seiten 42-48"));
    }

    #[test]
    fn resolve_event_color_respects_custom_and_fallback() {
        let mut custom = HashMap::new();
        custom.insert("referat".to_string(), "11".to_string());
        custom.insert("school".to_string(), "9".to_string());
        custom.insert("Klausur".to_string(), "3".to_string());
        custom.insert("bad".to_string(), "99".to_string());

        assert_eq!(resolve_event_color(&custom, "Referat", "4"), "11");
        assert_eq!(resolve_event_color(&custom, "school", "10"), "9");
        assert_eq!(resolve_event_color(&custom, "Klausur", "11"), "3");
        assert_eq!(resolve_event_color(&custom, "Hausaufgabe", "7"), "7");
        assert_eq!(resolve_event_color(&custom, "bad", "8"), "8");
    }
}
