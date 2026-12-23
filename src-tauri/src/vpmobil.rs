use chrono::{Datelike, Duration, Local, NaiveDate};
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StandardPlanSlot {
    pub stunde: String,
    pub start: String,
    pub ende: String,
    pub fach: String,
    pub raum: String,
    pub lehrer: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub geaendert: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpWeekResult {
    pub ok: bool,
    pub message: String,
    pub known_courses: Vec<String>,
    pub standard_plan: BTreeMap<String, Vec<StandardPlanSlot>>,
    pub live_days: BTreeMap<String, Vec<StandardPlanSlot>>,
}

fn time_to_minutes(t: &str) -> u32 {
    let mut parts = t.trim().split(':');
    let h = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(99);
    let m = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    h * 60 + m
}

fn is_cancelled(slot: &StandardPlanSlot) -> bool {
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

/// Extrahiert ein Kurskürzel (z.B. "if1", "if2", "MA1", "ku1") aus einem VpMobil-Info-Text
/// wie "if1 Frau Muster fällt aus", falls <Fa> nur "---" liefert.
pub fn extract_course_from_info(info: &str) -> Option<String> {
    let first = info
        .split_whitespace()
        .next()?
        .trim_matches(|c: char| !c.is_alphanumeric());
    if first.len() < 2 || first.len() > 6 {
        return None;
    }
    let bytes = first.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
        i += 1;
    }
    // Muster: 2-4 Buchstaben gefolgt von 1-2 Ziffern (z.B. if1, if2, MA1, ku1, de2, SK1)
    if (2..=4).contains(&i) && i < bytes.len() && bytes[i..].iter().all(|b| b.is_ascii_digit()) {
        return Some(first.to_string());
    }
    None
}

fn parse_vp_xml(xml: &str, target_class: &str) -> Result<Vec<StandardPlanSlot>, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let target_lower = target_class.trim().to_lowercase();
    let mut in_kl = false;
    let mut matched_kl = false;
    let mut in_kurz = false;
    let mut in_std = false;
    let mut current_tag = String::new();

    let mut current_slot = StandardPlanSlot {
        stunde: String::new(),
        start: String::new(),
        ende: String::new(),
        fach: String::new(),
        raum: String::new(),
        lehrer: String::new(),
        info: None,
        geaendert: None,
    };
    let mut slot_changed = false;
    let mut results = Vec::new();
    let mut buf = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                let has_attrs = e.attributes().next().is_some();
                match name.as_str() {
                    "Kl" => {
                        in_kl = true;
                        matched_kl = false;
                    }
                    "Kurz" if in_kl => in_kurz = true,
                    "Std" if matched_kl => {
                        in_std = true;
                        slot_changed = false;
                        current_slot = StandardPlanSlot {
                            stunde: String::new(),
                            start: String::new(),
                            ende: String::new(),
                            fach: String::new(),
                            raum: String::new(),
                            lehrer: String::new(),
                            info: None,
                            geaendert: None,
                        };
                    }
                    "St" | "Beginn" | "Ende" | "Fa" | "Ra" | "Le" | "If" if in_std => {
                        current_tag = name;
                        if has_attrs && matches!(current_tag.as_str(), "Fa" | "Ra" | "Le") {
                            slot_changed = true;
                        }
                    }
                    _ => {}
                }
            }
            // Selbstschließende Tags wie <Fa ae="FaGeaendert"/> korrekt erkennen!
            Ok(Event::Empty(e)) if in_std => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                let has_attrs = e.attributes().next().is_some();
                if matches!(name.as_str(), "Fa" | "Ra" | "Le") && has_attrs {
                    slot_changed = true;
                }
                if name == "Fa" && current_slot.fach.is_empty() {
                    current_slot.fach = "---".to_string();
                }
            }
            Ok(Event::Text(t)) => {
                let text = t.unescape().unwrap_or_default().trim().to_string();
                if in_kurz && text.to_lowercase() == target_lower {
                    matched_kl = true;
                } else if in_std && !current_tag.is_empty() {
                    match current_tag.as_str() {
                        "St" => current_slot.stunde = text,
                        "Beginn" => current_slot.start = text,
                        "Ende" => current_slot.ende = text,
                        "Fa" => current_slot.fach = text,
                        "Ra" => current_slot.raum = text,
                        "Le" => current_slot.lehrer = text,
                        "If" => {
                            if !text.is_empty() {
                                slot_changed = true;
                                current_slot.info = Some(text);
                            }
                        }
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                match name.as_str() {
                    "Kl" => {
                        if matched_kl {
                            break;
                        }
                        in_kl = false;
                        matched_kl = false;
                    }
                    "Kurz" => in_kurz = false,
                    "Std" if in_std => {
                        if current_slot.fach.trim().is_empty() {
                            current_slot.fach = "---".to_string();
                        }
                        if is_cancelled(&current_slot) {
                            slot_changed = true;
                            if current_slot.info.is_none() {
                                current_slot.info = Some("Entfällt".to_string());
                            }
                        }
                        current_slot.geaendert = Some(slot_changed);
                        results.push(current_slot.clone());
                        in_std = false;
                    }
                    "St" | "Beginn" | "Ende" | "Fa" | "Ra" | "Le" | "If" => {
                        current_tag.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("XML-Parse-Fehler: {e}")),
            _ => {}
        }
        buf.clear();
    }

    // Numerisch nach Minuten seit Mitternacht & Stundennummer sortieren (Fix für 7./8. Stunde!)
    results.sort_by(|a, b| {
        time_to_minutes(&a.start)
            .cmp(&time_to_minutes(&b.start))
            .then_with(|| {
                a.stunde
                    .parse::<u32>()
                    .unwrap_or(99)
                    .cmp(&b.stunde.parse::<u32>().unwrap_or(99))
            })
    });

    Ok(results)
}

async fn fetch_day(
    client: &reqwest::Client,
    schulnummer: &str,
    user: &str,
    pass: &str,
    klasse: &str,
    date: NaiveDate,
) -> Result<Vec<StandardPlanSlot>, String> {
    let url = format!(
        "https://www.stundenplan24.de/{}/mobil/mobdaten/PlanKl{}.xml",
        schulnummer.trim(),
        date.format("%Y%m%d")
    );

    let resp = client
        .get(&url)
        .basic_auth(user.trim(), Some(pass))
        .send()
        .await
        .map_err(|e| format!("VpMobil24-Verbindungsfehler: {e}"))?;

    match resp.status().as_u16() {
        401 => Err("VpMobil24-Login fehlgeschlagen (Benutzername oder Passwort falsch).".to_string()),
        404 => Ok(Vec::new()),
        code if code >= 400 => Err(format!("VpMobil24-Fehler (HTTP {code}).")),
        _ => {
            let xml = resp
                .text()
                .await
                .map_err(|e| format!("Fehler beim Lesen der Antwort: {e}"))?;
            parse_vp_xml(&xml, klasse)
        }
    }
}

pub async fn sync_reference_week(
    schulnummer: String,
    username: String,
    password: String,
    klasse: String,
    hidden_courses: Vec<String>,
) -> VpWeekResult {
    if schulnummer.trim().is_empty() || klasse.trim().is_empty() {
        return VpWeekResult {
            ok: false,
            message: "Bitte Schulnummer und Klasse eintragen.".to_string(),
            known_courses: Vec::new(),
            standard_plan: BTreeMap::new(),
            live_days: BTreeMap::new(),
        };
    }

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return VpWeekResult {
                ok: false,
                message: format!("HTTP-Client-Fehler: {e}"),
                known_courses: Vec::new(),
                standard_plan: BTreeMap::new(),
                live_days: BTreeMap::new(),
            }
        }
    };

    let user = if username.trim().is_empty() {
        "schueler".to_string()
    } else {
        username
    };

    let _hidden: HashSet<String> = hidden_courses.into_iter().collect();
    let mut known: BTreeSet<String> = BTreeSet::new();
    let mut standard_plan: BTreeMap<String, Vec<StandardPlanSlot>> = BTreeMap::new();
    let mut live_days: BTreeMap<String, Vec<StandardPlanSlot>> = BTreeMap::new();
    let mut found_days: HashSet<u32> = HashSet::new();

    let today = Local::now().date_naive();

    // Heute + nächste 5 Werktage live laden
    for fwd in 0..=6 {
        let d = today + Duration::days(fwd);
        let wd = d.weekday().num_days_from_monday();
        if wd > 4 {
            continue;
        }
        match fetch_day(&client, &schulnummer, &user, &password, &klasse, d).await {
            Ok(stunden) if !stunden.is_empty() => {
                for s in &stunden {
                    if !s.fach.is_empty() && s.fach != "---" {
                        known.insert(s.fach.clone());
                    } else if let Some(info) = s.info.as_deref() {
                        if let Some(code) = extract_course_from_info(info) {
                            known.insert(code);
                        }
                    }
                }
                live_days.insert(d.format("%Y-%m-%d").to_string(), stunden);
            }
            Ok(_) => {}
            Err(msg) => {
                return VpWeekResult {
                    ok: false,
                    message: msg,
                    known_courses: Vec::new(),
                    standard_plan: BTreeMap::new(),
                    live_days: BTreeMap::new(),
                };
            }
        }
    }

    // Rückblickend die letzten 28 Tage prüfen & pro (Wochentag, Stunde, Fach) alle regulären Kurse lernen!
    // Wichtig für Oberstufe/Kurssystem:
    // - Parallele Kurse (z.B. MA1 neben DE1/DE2) werden NICHT per max_by_key verworfen!
    // - Auch Kurse, die wochenlang ausfielen (z.B. if1/if2 "Frau Muster fällt aus") oder als
    //   Selbstaufgaben markiert waren (z.B. MA1 "selbst. (v)"), bleiben im Standard-Plan erhalten.
    // - Der Kurs-Filter wird erst bei Anzeige/Google-Sync angewendet, damit Filter-Änderungen sofort wirken.
    let mut learned: BTreeMap<(u32, String, String), (usize, StandardPlanSlot)> = BTreeMap::new();
    for offset in 0..28 {
        let d = today - Duration::days(offset);
        let wd = d.weekday().num_days_from_monday();
        if wd > 4 {
            continue;
        }
        let iso = d.format("%Y-%m-%d").to_string();
        let day_stunden = if let Some(cached) = live_days.get(&iso) {
            cached.clone()
        } else {
            match fetch_day(&client, &schulnummer, &user, &password, &klasse, d).await {
                Ok(s) => {
                    if !s.is_empty() && offset <= 14 {
                        live_days.insert(iso.clone(), s.clone());
                    }
                    s
                }
                Err(msg) => {
                    return VpWeekResult {
                        ok: false,
                        message: msg,
                        known_courses: Vec::new(),
                        standard_plan: BTreeMap::new(),
                        live_days: BTreeMap::new(),
                    };
                }
            }
        };

        for s in &day_stunden {
            let effective_fach = if !s.fach.trim().is_empty() && s.fach.trim() != "---" {
                Some(s.fach.trim().to_string())
            } else {
                s.info.as_deref().and_then(extract_course_from_info)
            };

            let Some(fach_name) = effective_fach else {
                continue;
            };

            known.insert(fach_name.clone());

            let st_key = s.stunde.trim().trim_start_matches('0').to_string();
            let st_norm = if st_key.is_empty() {
                s.start.clone()
            } else {
                st_key
            };
            let entry_key = (wd, st_norm, fach_name.to_lowercase());
            let cancelled = is_cancelled(s);
            let weight = if !cancelled && !s.geaendert.unwrap_or(false) {
                3
            } else if !cancelled {
                2
            } else {
                1
            };

            let mut clean_slot = s.clone();
            clean_slot.fach = fach_name;
            clean_slot.info = None;
            clean_slot.geaendert = None;

            match learned.get_mut(&entry_key) {
                Some((score, existing)) => {
                    // Raum/Lehrer aus regulärer (nicht ausgefallener) Stunde bevorzugen
                    if !cancelled && (!s.geaendert.unwrap_or(false) || existing.raum.is_empty()) {
                        if !clean_slot.raum.is_empty() {
                            existing.raum = clean_slot.raum;
                        }
                        if !clean_slot.lehrer.is_empty() {
                            existing.lehrer = clean_slot.lehrer;
                        }
                        if !clean_slot.start.is_empty() {
                            existing.start = clean_slot.start;
                        }
                        if !clean_slot.ende.is_empty() {
                            existing.ende = clean_slot.ende;
                        }
                    }
                    *score += weight;
                }
                None => {
                    learned.insert(entry_key, (weight, clean_slot));
                }
            }
        }
    }

    for wd in 0..5u32 {
        let mut day_slots: Vec<StandardPlanSlot> = Vec::new();
        for ((entry_wd, _st, _fach), (_score, slot)) in &learned {
            if *entry_wd != wd {
                continue;
            }
            day_slots.push(slot.clone());
        }
        if !day_slots.is_empty() {
            day_slots.sort_by(|a, b| {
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
            standard_plan.insert(wd.to_string(), day_slots);
            found_days.insert(wd);
        }
    }

    VpWeekResult {
        ok: true,
        message: format!(
            "Verbunden! {} Live-Tage, {}/5 Standard-Tage & {} Kurse geladen.",
            live_days.len(),
            found_days.len(),
            known.len()
        ),
        known_courses: known.into_iter().collect(),
        standard_plan,
        live_days,
    }
}
