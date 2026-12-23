use regex::Regex;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteEntry {
    pub id: u64,
    pub fach: String,
    pub punkte: f64,
    pub gewichtung: f64,
    pub typ: String,
    pub bemerkung: String,
    pub datum: String,
    pub quelle: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CevexSyncResult {
    pub ok: bool,
    pub message: String,
    pub entries: Vec<NoteEntry>,
    pub klausuren: usize,
}

fn parse_cevex_lines(raw_text: &str) -> (Vec<NoteEntry>, usize) {
    let fach_re = Regex::new(r"^[A-Za-zÄÖÜäöüß]{1,4}\s*-\s*(.+)$").unwrap();
    let date_re = Regex::new(r"(\d{2})\.(\d{2})\.(\d{4})").unwrap();
    let points_re = Regex::new(r"^\d{1,2}(?:[.,]\d+)?$").unwrap();

    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut current_fach: Option<String> = None;
    let mut entries = Vec::new();
    let mut klausuren = 0usize;
    let base_ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(1_700_000_000_000);

    for line in raw_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.to_lowercase().starts_with("datum") {
            continue;
        }

        // Fachzeilen erkennen: entweder ohne Tab oder als einzige gefüllte Tab-Zelle
        let non_empty_cells: Vec<&str> = line
            .split('\t')
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .collect();

        if non_empty_cells.len() == 1 {
            if let Some(caps) = fach_re.captures(non_empty_cells[0]) {
                let candidate = caps[1].trim();
                if candidate.len() >= 3 && !date_re.is_match(candidate) {
                    current_fach = Some(candidate.to_string());
                    continue;
                }
            }
        }

        if let Some(ref fach) = current_fach {
            // Führende leere Zellen ignorieren
            if let Some(first) = non_empty_cells.first() {
                if let Some(dcaps) = date_re.captures(first) {
                    // Zweite nicht-leere Zelle muss eine gültige Punktzahl (0–15) sein
                    let Some(pt_str) = non_empty_cells.get(1) else {
                        continue;
                    };
                    if !points_re.is_match(pt_str) {
                        continue;
                    }
                    let Ok(punkte) = pt_str.replace(',', ".").parse::<f64>() else {
                        continue;
                    };
                    if !(0.0..=15.0).contains(&punkte) {
                        continue;
                    }

                    let datum_iso = format!("{}-{}-{}", &dcaps[3], &dcaps[2], &dcaps[1]);
                    let bemerkung = non_empty_cells
                        .get(2)
                        .copied()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let wichtung = non_empty_cells
                        .get(3)
                        .copied()
                        .unwrap_or("")
                        .to_lowercase();

                    let is_klausur = wichtung.contains("klausur")
                        || bemerkung.to_lowercase().contains("klausur");
                    let gewichtung = if wichtung.contains("doppelt") { 2.0 } else { 1.0 };

                    let key = format!("{fach}|{datum_iso}|{punkte}|{bemerkung}");
                    if !seen_keys.insert(key) {
                        continue;
                    }

                    entries.push(NoteEntry {
                        id: base_ts + entries.len() as u64,
                        fach: fach.clone(),
                        punkte,
                        gewichtung,
                        typ: if is_klausur {
                            "Klausur".to_string()
                        } else {
                            "Sonstige".to_string()
                        },
                        bemerkung,
                        datum: datum_iso,
                        quelle: "Cevex".to_string(),
                    });
                    if is_klausur {
                        klausuren += 1;
                    }
                }
            }
        }
    }

    (entries, klausuren)
}

/// Wandelt HTML-Dokument so um, dass sowohl Fach-Überschriften (h1-h4/div/b/strong/tr)
/// als auch Tabellendaten (tr/th/td) in sauberer Reihenfolge erscheinen!
fn html_to_structured_lines(html: &str) -> String {
    let doc = Html::parse_document(html);
    let block_sel = Selector::parse("h1, h2, h3, h4, h5, tr, caption").unwrap();
    let cell_sel = Selector::parse("th, td").unwrap();
    let ws_re = Regex::new(r"\s+").unwrap();
    let mut out = String::new();

    for el in doc.select(&block_sel) {
        let tag = el.value().name();
        if tag == "tr" {
            let cells: Vec<String> = el
                .select(&cell_sel)
                .map(|c| {
                    let raw = c.text().collect::<Vec<_>>().join(" ");
                    ws_re.replace_all(raw.trim(), " ").into_owned()
                })
                .collect();
            if cells.iter().any(|c| !c.is_empty()) {
                out.push_str(&cells.join("\t"));
                out.push('\n');
            }
        } else {
            let raw = el.text().collect::<Vec<_>>().join(" ");
            let clean = ws_re.replace_all(raw.trim(), " ").into_owned();
            if !clean.is_empty() {
                out.push_str(&clean);
                out.push('\n');
            }
        }
    }

    out
}

/// Leichtgewichtiger nativer Cevex-Sync mit Cookie-Jar (100% ohne Playwright / Chromium).
/// Gibt bei Erfolg die **echte, aktuelle** Liste der Cevex-Noten zurück, sodass alte Demo-Daten
/// sauber ersetzt werden können.
pub async fn sync_http(
    url_str: String,
    username: String,
    password: String,
    _existing_noten: Vec<NoteEntry>,
) -> CevexSyncResult {
    if url_str.trim().is_empty() || username.trim().is_empty() || password.is_empty() {
        return CevexSyncResult {
            ok: false,
            message: "Bitte URL, Benutzername und Passwort eingeben.".to_string(),
            entries: Vec::new(),
            klausuren: 0,
        };
    }

    let base_url = match Url::parse(url_str.trim()) {
        Ok(u) => u,
        Err(_) => {
            return CevexSyncResult {
                ok: false,
                message: "Ungültige Cevex-URL.".to_string(),
                entries: Vec::new(),
                klausuren: 0,
            }
        }
    };

    let client = match reqwest::Client::builder()
        .cookie_store(true)
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) planer-v2/0.1")
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return CevexSyncResult {
                ok: false,
                message: format!("HTTP-Client-Fehler: {e}"),
                entries: Vec::new(),
                klausuren: 0,
            }
        }
    };

    let get_resp = match client.get(base_url.clone()).send().await {
        Ok(r) => r,
        Err(e) => {
            return CevexSyncResult {
                ok: false,
                message: format!("Cevex nicht erreichbar: {e}"),
                entries: Vec::new(),
                klausuren: 0,
            }
        }
    };

    let get_url = get_resp.url().clone();
    let get_html = match get_resp.text().await {
        Ok(t) => t,
        Err(e) => {
            return CevexSyncResult {
                ok: false,
                message: format!("Antwort konnte nicht gelesen werden: {e}"),
                entries: Vec::new(),
                klausuren: 0,
            }
        }
    };

    let (action_url, form_params, has_form) = {
        let doc = Html::parse_document(&get_html);
        let form_sel = Selector::parse("form").unwrap();
        let input_sel = Selector::parse("input").unwrap();

        if let Some(form) = doc.select(&form_sel).next() {
            let action = form.value().attr("action").unwrap_or("");
            let target = get_url.join(action).unwrap_or_else(|_| get_url.clone());

            let mut params: Vec<(String, String)> = Vec::new();
            let mut user_set = false;
            let mut pass_set = false;

            for inp in form.select(&input_sel) {
                let Some(name) = inp.value().attr("name") else {
                    continue;
                };
                let itype = inp.value().attr("type").unwrap_or("text").to_lowercase();
                match itype.as_str() {
                    "password" if !pass_set => {
                        params.push((name.to_string(), password.clone()));
                        pass_set = true;
                    }
                    "text" | "email" if !user_set => {
                        params.push((name.to_string(), username.trim().to_string()));
                        user_set = true;
                    }
                    "hidden" => {
                        params.push((
                            name.to_string(),
                            inp.value().attr("value").unwrap_or("").to_string(),
                        ));
                    }
                    "submit" => {
                        if let Some(val) = inp.value().attr("value") {
                            params.push((name.to_string(), val.to_string()));
                        }
                    }
                    _ => {}
                }
            }
            (target, params, true)
        } else {
            (get_url.clone(), Vec::new(), false)
        }
    };

    let final_html = if has_form {
        match client.post(action_url).form(&form_params).send().await {
            Ok(resp) => match resp.text().await {
                Ok(t) => t,
                Err(e) => {
                    return CevexSyncResult {
                        ok: false,
                        message: format!("Login-Antwort nicht lesbar: {e}"),
                        entries: Vec::new(),
                        klausuren: 0,
                    }
                }
            },
            Err(e) => {
                return CevexSyncResult {
                    ok: false,
                    message: format!("Cevex-Login fehlgeschlagen: {e}"),
                    entries: Vec::new(),
                    klausuren: 0,
                }
            }
        }
    } else {
        get_html
    };

    let lines = html_to_structured_lines(&final_html);
    let (entries, klausuren) = parse_cevex_lines(&lines);

    if !entries.is_empty() {
        return CevexSyncResult {
            ok: true,
            message: format!(
                "{} echte Note(n) ({} Klausur(en)) aus Cevex geladen!",
                entries.len(),
                klausuren
            ),
            entries,
            klausuren,
        };
    }

    let still_login = final_html.to_lowercase().contains("type=\"password\"")
        || final_html.to_lowercase().contains("type='password'");

    if still_login {
        CevexSyncResult {
            ok: false,
            message: "Cevex nutzt hier eine JavaScript-Weiterleitung oder die Zugangsdaten wurden abgewiesen. Bitte nutze den Text-Import.".to_string(),
            entries: Vec::new(),
            klausuren: 0,
        }
    } else {
        CevexSyncResult {
            ok: false,
            message: "Eingeloggt, aber die Noten-Tabelle wird auf dieser Cevex-Seite per JavaScript nachgeladen. Bitte kopiere deine Noten einmalig über den Text-Import.".to_string(),
            entries: Vec::new(),
            klausuren: 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_sport_with_grade_and_skips_empty_spanish() {
        let sample = "\
SP - Sport
Datum\tPunkte\tBemerkung\tWichtung
12.11.2026\t13\tLeichtathletik\tSonstige
SN - Spanisch
Datum\tPunkte\tBemerkung\tWichtung
Keine Noten eingetragen
MA - Mathematik
18.11.2026\t11\t1. Klausur\tKlausur
";
        let (entries, klausuren) = parse_cevex_lines(sample);
        let subjects: Vec<&str> = entries.iter().map(|e| e.fach.as_str()).collect();
        assert_eq!(subjects, vec!["Sport", "Mathematik"]);
        assert_eq!(klausuren, 1);
    }
}
