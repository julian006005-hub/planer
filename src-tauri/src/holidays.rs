use chrono::{Datelike, Local};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HolidayEntry {
    pub start: String,
    pub end: String,
    pub name: String,
    pub state_code: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenHolidayName {
    language: String,
    text: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenHolidayItem {
    start_date: String,
    end_date: String,
    name: Vec<OpenHolidayName>,
}

fn clean_holiday_name(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    if lower.contains("weihnacht") {
        "Weihnachtsferien".to_string()
    } else if lower.contains("winter") {
        "Winterferien".to_string()
    } else if lower.contains("oster") {
        "Osterferien".to_string()
    } else if lower.contains("pfingst") {
        "Pfingstferien".to_string()
    } else if lower.contains("sommer") {
        "Sommerferien".to_string()
    } else if lower.contains("herbst") {
        "Herbstferien".to_string()
    } else if lower.contains("fasching") {
        "Faschingsferien".to_string()
    } else {
        raw.to_string()
    }
}

pub async fn fetch_holidays(state_code: String) -> Result<Vec<HolidayEntry>, String> {
    let code = state_code.trim().to_uppercase();
    let year = Local::now().year();
    let url = format!(
        "https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&subdivisionCode=DE-{code}&languageIsoCode=DE&validFrom={year}-01-01&validTo={}-12-31",
        year + 1
    );

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP-Fehler: {e}"))?;

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Ferien-API nicht erreichbar: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Ferien-API HTTP {}", resp.status().as_u16()));
    }

    let items: Vec<OpenHolidayItem> = resp
        .json()
        .await
        .map_err(|e| format!("Ungültige Ferien-Antwort: {e}"))?;

    let mut out: Vec<HolidayEntry> = items
        .into_iter()
        .map(|it| {
            let de_name = it
                .name
                .iter()
                .find(|n| n.language == "DE")
                .or_else(|| it.name.first())
                .map(|n| n.text.as_str())
                .unwrap_or("Ferien");
            HolidayEntry {
                start: it.start_date.chars().take(10).collect(),
                end: it.end_date.chars().take(10).collect(),
                name: clean_holiday_name(de_name),
                state_code: code.clone(),
            }
        })
        .collect();

    out.sort_by(|a, b| a.start.cmp(&b.start));
    Ok(out)
}
