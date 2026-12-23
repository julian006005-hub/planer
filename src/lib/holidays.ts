import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./persistence";
import type { HolidayEntry } from "../types/planer";

export const GERMAN_STATES: { value: string; label: string }[] = [
  { value: "BW", label: "Baden-Württemberg" },
  { value: "BY", label: "Bayern" },
  { value: "BE", label: "Berlin" },
  { value: "BB", label: "Brandenburg" },
  { value: "HB", label: "Bremen" },
  { value: "HH", label: "Hamburg" },
  { value: "HE", label: "Hessen" },
  { value: "MV", label: "Mecklenburg-Vorpommern" },
  { value: "NI", label: "Niedersachsen" },
  { value: "NW", label: "Nordrhein-Westfalen" },
  { value: "RP", label: "Rheinland-Pfalz" },
  { value: "SL", label: "Saarland" },
  { value: "SN", label: "Sachsen" },
  { value: "ST", label: "Sachsen-Anhalt" },
  { value: "SH", label: "Schleswig-Holstein" },
  { value: "TH", label: "Thüringen" },
];

interface OpenHolidayItem {
  startDate: string;
  endDate: string;
  name: { language: string; text: string }[];
}

function cleanHolidayName(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower.includes("weihnacht")) return "Weihnachtsferien";
  if (lower.includes("winter")) return "Winterferien";
  if (lower.includes("oster")) return "Osterferien";
  if (lower.includes("pfingst")) return "Pfingstferien";
  if (lower.includes("sommer")) return "Sommerferien";
  if (lower.includes("herbst")) return "Herbstferien";
  if (lower.includes("fasching")) return "Faschingsferien";
  if (lower.includes("himmelfahrt")) return "Brückentag";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Lädt echte Schulferien für das gewählte Bundesland über OpenHolidaysAPI
 * (ein einziger Request, kein API-Key, kein Rate-Limit wie bei ferien-api.de).
 */
export async function fetchHolidaysForState(
  stateCode: string,
  years: number[] = [new Date().getFullYear(), new Date().getFullYear() + 1]
): Promise<{ ok: boolean; holidays: HolidayEntry[]; message: string }> {
  const code = stateCode.trim().toUpperCase();
  if (!code) {
    return { ok: false, holidays: [], message: "Bitte Bundesland wählen." };
  }

  if (isTauriRuntime()) {
    try {
      const holidays = await invoke<HolidayEntry[]>("fetch_school_holidays", {
        stateCode: code,
      });
      const stateLabel =
        GERMAN_STATES.find((s) => s.value === code)?.label ?? code;
      return {
        ok: true,
        holidays,
        message: `${holidays.length} Ferienzeiträume für ${stateLabel} geladen.`,
      };
    } catch (err) {
      return {
        ok: false,
        holidays: [],
        message: `Ferien-API (Rust): ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const url = `/api-holidays/SchoolHolidays?countryIsoCode=DE&subdivisionCode=DE-${code}&languageIsoCode=DE&validFrom=${minYear}-01-01&validTo=${maxYear}-12-31`;

  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json" },
    });

    if (!resp.ok) {
      return {
        ok: false,
        holidays: [],
        message: `Ferien konnten nicht geladen werden (HTTP ${resp.status}).`,
      };
    }

    const items = (await resp.json()) as OpenHolidayItem[];
    const collected: HolidayEntry[] = items
      .filter((it) => it.startDate && it.endDate)
      .map((it) => {
        const deName =
          it.name?.find((n) => n.language === "DE")?.text ??
          it.name?.[0]?.text ??
          "Ferien";
        return {
          start: it.startDate.slice(0, 10),
          end: it.endDate.slice(0, 10),
          name: cleanHolidayName(deName),
          stateCode: code,
        };
      })
      .sort((a, b) => a.start.localeCompare(b.start));

    if (collected.length === 0) {
      return {
        ok: false,
        holidays: [],
        message: "Keine Ferientermine für dieses Bundesland gefunden.",
      };
    }

    const stateLabel =
      GERMAN_STATES.find((s) => s.value === code)?.label ?? code;
    return {
      ok: true,
      holidays: collected,
      message: `${collected.length} Ferienzeiträume für ${stateLabel} geladen.`,
    };
  } catch (err) {
    return {
      ok: false,
      holidays: [],
      message: `Ferien-API nicht erreichbar: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function findHolidayForDate(
  isoDate: string,
  holidays?: HolidayEntry[]
): HolidayEntry | null {
  if (!holidays || holidays.length === 0) return null;
  for (const h of holidays) {
    if (isoDate >= h.start && isoDate <= h.end) {
      return h;
    }
  }
  return null;
}
