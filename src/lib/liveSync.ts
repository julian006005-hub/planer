import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./persistence";
import { toIsoDate, toPlanWeekdayKey } from "./schedule";
import type { NoteEntry, StandardPlanSlot } from "../types/planer";
import { parseCevexText } from "./scoring";

export interface VpFetchResult {
  ok: boolean;
  message: string;
  stunden?: StandardPlanSlot[];
  knownCourses?: string[];
  standardPlan?: Record<string, StandardPlanSlot[]>;
  liveDays?: Record<string, StandardPlanSlot[]>;
}

function formatYyyymmdd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

function encodeBasicAuth(user: string, pass: string): string {
  const bytes = new TextEncoder().encode(`${user}:${pass}`);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `Basic ${btoa(binary)}`;
}

function parseVpXml(xmlText: string, targetClass: string): StandardPlanSlot[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  const parserErr = doc.querySelector("parsererror");
  if (parserErr) {
    throw new Error("Ungültige XML-Antwort von VpMobil24.");
  }

  const targetLower = targetClass.trim().toLowerCase();
  const klNodes = Array.from(doc.querySelectorAll("Kl"));
  const matchedKl = klNodes.find(
    (kl) =>
      (kl.querySelector("Kurz")?.textContent ?? "").trim().toLowerCase() ===
      targetLower
  );

  if (!matchedKl) return [];

  const stdNodes = Array.from(matchedKl.querySelectorAll("Pl > Std"));
  return stdNodes.map((std) => {
    const faEl = std.querySelector("Fa");
    const raEl = std.querySelector("Ra");
    const leEl = std.querySelector("Le");

    const fach = (faEl?.textContent ?? "").trim() || "---";
    const raum = (raEl?.textContent ?? "").trim();
    const lehrer = (leEl?.textContent ?? "").trim();
    const info = (std.querySelector("If")?.textContent ?? "").trim();
    const faAe = (faEl?.getAttribute("ae") ?? "").toLowerCase();
    const isFaCancelled =
      fach === "---" ||
      fach === "" ||
      faAe.includes("entf") ||
      info.toLowerCase().includes("entf") ||
      info.toLowerCase().includes("ausfall");

    const geaendert = Boolean(
      (faEl && faEl.attributes.length > 0) ||
        (raEl && raEl.attributes.length > 0) ||
        (leEl && leEl.attributes.length > 0) ||
        info ||
        isFaCancelled
    );

    return {
      stunde: (std.querySelector("St")?.textContent ?? "").trim(),
      start: (std.querySelector("Beginn")?.textContent ?? "").trim(),
      ende: (std.querySelector("Ende")?.textContent ?? "").trim(),
      fach,
      raum,
      lehrer,
      info: isFaCancelled ? info || "Entfällt" : info || undefined,
      geaendert,
    };
  });
}

/**
 * Lädt einen einzelnen Tag live über den lokalen Dev-Proxy (/api-vpmobil)
 * – identische Logik wie core/cloud.py::VpMobilSyncService.
 */
export async function fetchVpMobilDay(
  schulnummer: string,
  username: string,
  password: string,
  klasse: string,
  date: Date
): Promise<{ ok: boolean; status: number; stunden: StandardPlanSlot[]; message: string }> {
  const sn = schulnummer.trim();
  const user = username.trim() || "schueler";
  if (!sn || !klasse.trim()) {
    return {
      ok: false,
      status: 0,
      stunden: [],
      message: "Bitte Schulnummer und Klasse eintragen.",
    };
  }

  const dateStr = formatYyyymmdd(date);
  const url = `/api-vpmobil/${encodeURIComponent(sn)}/mobil/mobdaten/PlanKl${dateStr}.xml`;

  try {
    const resp = await fetch(url, {
      headers: {
        Authorization: encodeBasicAuth(user, password),
      },
    });

    if (resp.status === 401) {
      return {
        ok: false,
        status: 401,
        stunden: [],
        message: "VpMobil24-Login fehlgeschlagen (Benutzername oder Passwort falsch).",
      };
    }
    if (resp.status === 404) {
      return {
        ok: true,
        status: 404,
        stunden: [],
        message: "Für diesen Tag liegt noch kein Plan vor.",
      };
    }
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        stunden: [],
        message: `VpMobil24-Fehler (HTTP ${resp.status}).`,
      };
    }

    const xmlText = await resp.text();
    const stunden = parseVpXml(xmlText, klasse);
    return {
      ok: true,
      status: 200,
      stunden,
      message: `${stunden.length} Einträge für Klasse ${klasse} geladen.`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      stunden: [],
      message: `Verbindungsfehler zu VpMobil24: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Lädt rückblickend die letzte reguläre Schulwoche (Mo–Fr) und extrahiert
 * erkannte Kurse sowie den Standard-Stundenplan.
 */
export async function syncVpMobilReferenceWeek(
  schulnummer: string,
  username: string,
  password: string,
  klasse: string,
  hiddenCourses: string[]
): Promise<VpFetchResult> {
  // In der nativen Tauri-App direkt über den Rust-XML-Client (kein CORS, kein Proxy)
  if (isTauriRuntime()) {
    try {
      const res = await invoke<{
        ok: boolean;
        message: string;
        knownCourses: string[];
        standardPlan: Record<string, StandardPlanSlot[]>;
        liveDays: Record<string, StandardPlanSlot[]>;
      }>("fetch_vpmobil_week", {
        schulnummer,
        username,
        password,
        klasse,
        hiddenCourses,
      });
      return res;
    } catch (err) {
      return {
        ok: false,
        message: `VpMobil24-Fehler (Rust): ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const hidden = new Set(hiddenCourses);
  const known = new Set<string>();
  const standardPlan: Record<string, StandardPlanSlot[]> = {};
  const liveDays: Record<string, StandardPlanSlot[]> = {};
  const foundDays = new Set<string>();
  let todayLessons: StandardPlanSlot[] = [];
  const today = new Date();

  // Zuerst heute + nächste 4 Werktage live abrufen (damit Ausfälle sofort sichtbar sind)
  for (let fwd = 0; fwd <= 4; fwd += 1) {
    const d = new Date(today);
    d.setDate(today.getDate() + fwd);
    const jsDay = d.getDay();
    if (jsDay === 0 || jsDay === 6) continue;
    const res = await fetchVpMobilDay(schulnummer, username, password, klasse, d);
    if (!res.ok) {
      return { ok: false, message: res.message };
    }
    if (res.stunden.length > 0) {
      liveDays[toIsoDate(d)] = res.stunden;
      if (fwd === 0) todayLessons = res.stunden;
      for (const s of res.stunden) {
        if (s.fach && s.fach !== "---") known.add(s.fach);
      }
    }
  }

  // Danach rückblickend die letzte reguläre Schulwoche für den Standard-Plan lernen
  for (let offset = 0; offset < 14; offset += 1) {
    if (foundDays.size === 5) break;
    const d = new Date(today);
    d.setDate(today.getDate() - offset);
    const jsDay = d.getDay();
    if (jsDay === 0 || jsDay === 6) continue;

    const wdKey = toPlanWeekdayKey(d);
    if (foundDays.has(wdKey)) continue;

    const iso = toIsoDate(d);
    let dayStunden = liveDays[iso];
    if (!dayStunden) {
      const res = await fetchVpMobilDay(schulnummer, username, password, klasse, d);
      if (!res.ok) {
        return { ok: false, message: res.message };
      }
      dayStunden = res.stunden;
      if (dayStunden.length > 0) liveDays[iso] = dayStunden;
    }

    if (offset === 0 && dayStunden.length > 0) todayLessons = dayStunden;

    for (const s of dayStunden) {
      if (s.fach && s.fach !== "---") known.add(s.fach);
    }

    const regulaer = dayStunden
      .filter((s) => {
        const info = (s.info ?? "").toLowerCase();
        const ausfall = s.fach === "---" || info.includes("entfällt");
        return s.fach && !ausfall && !s.geaendert && !hidden.has(s.fach);
      })
      .sort((a, b) => {
        const cmp = a.start.localeCompare(b.start);
        return cmp !== 0 ? cmp : Number(a.stunde || 99) - Number(b.stunde || 99);
      })
      .map(({ stunde, start, ende, fach, raum, lehrer }) => ({
        stunde,
        start,
        ende,
        fach,
        raum,
        lehrer,
      }));

    if (regulaer.length > 0) {
      standardPlan[wdKey] = regulaer;
      foundDays.add(wdKey);
    }
  }

  return {
    ok: true,
    message: `Verbunden! ${Object.keys(liveDays).length} Live-Tage, ${foundDays.size}/5 Standard-Tage & ${known.size} Kurse geladen.`,
    stunden: todayLessons,
    knownCourses: Array.from(known).sort((a, b) => a.localeCompare(b, "de")),
    standardPlan,
    liveDays,
  };
}

/**
 * Prüft die Erreichbarkeit von Cevex (homeinfopoint.de) über den lokalen Dev-Proxy
 * ohne Playwright. Bei geschützten Multi-Step-Logins weisen wir sauber auf den Text-Import
 * oder die native Rust-HTTP-Session hin.
 */
export async function testCevexConnection(
  url: string,
  username: string,
  password: string
): Promise<{ ok: boolean; message: string }> {
  const cleanUrl = url.trim();
  if (!cleanUrl || !username.trim() || !password) {
    return {
      ok: false,
      message: "Bitte URL, Benutzername und Passwort ausfüllen.",
    };
  }

  let proxyPath: string;
  try {
    const parsed = new URL(cleanUrl);
    if (!parsed.hostname.includes("homeinfopoint.de")) {
      return {
        ok: false,
        message:
          "Im Browser-Dev-Modus ist der Proxy für homeinfopoint.de eingerichtet. Nutze sonst den Text-Import oder die Tauri-Desktop-App.",
      };
    }
    proxyPath = `/api-cevex${parsed.pathname}${parsed.search}`;
  } catch {
    return { ok: false, message: "Bitte eine gültige https://-URL eingeben." };
  }

  try {
    const resp = await fetch(proxyPath, { method: "GET" });
    if (!resp.ok) {
      return {
        ok: false,
        message: `Cevex-Server antwortete mit HTTP ${resp.status}.`,
      };
    }
    const html = await resp.text();
    const hasLoginForm = /type=["']password["']/i.test(html);
    if (hasLoginForm) {
      return {
        ok: true,
        message:
          "Cevex-Loginseite live erreichbar! Der automatische Cookie-Login läuft in der Tauri-Rust-App – bis dahin kannst du Noten direkt per Text-Import übernehmen.",
      };
    }
    return {
      ok: true,
      message: "Cevex-Server live erreichbar.",
    };
  } catch (err) {
    return {
      ok: false,
      message: `Verbindung zu Cevex fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Führt einen leichtgewichtigen Auto-Sync-Versuch gegen Cevex durch (ohne Playwright).
 * Falls die Schulinstanz einen JavaScript-/Session-Login erzwingt, geben wir ehrlich
 * Bescheid und verweisen auf den Text-Import bzw. den kommenden nativen Rust-Cookie-Client.
 */
export async function syncCevexNow(
  url: string,
  username: string,
  password: string,
  existingNoten: NoteEntry[]
): Promise<{
  ok: boolean;
  needsTextFallback?: boolean;
  message: string;
  entries?: NoteEntry[];
  klausuren?: number;
}> {
  // In der nativen Tauri-App direkt über den Rust-Cookie-Client (kein Playwright, kein CORS!)
  if (isTauriRuntime()) {
    try {
      const res = await invoke<{
        ok: boolean;
        message: string;
        entries: NoteEntry[];
        klausuren: number;
      }>("sync_cevex_http", {
        url,
        username,
        password,
        existingNoten,
      });
      return {
        ok: res.ok,
        message: res.message,
        entries: res.entries,
        klausuren: res.klausuren,
        needsTextFallback: !res.ok,
      };
    } catch (err) {
      return {
        ok: false,
        needsTextFallback: true,
        message: `Cevex-Fehler (Rust): ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const cleanUrl = url.trim();
  if (!cleanUrl || !username.trim() || !password) {
    return {
      ok: false,
      message: "Bitte zuerst URL, Benutzername und Passwort eintragen.",
    };
  }

  let proxyBase: string;
  try {
    const parsed = new URL(cleanUrl);
    if (!parsed.hostname.includes("homeinfopoint.de")) {
      return {
        ok: false,
        needsTextFallback: true,
        message:
          "Im Browser-Dev-Modus wird nur homeinfopoint.de über den Proxy erreicht. Nutze den Text-Import als Fallback.",
      };
    }
    proxyBase = `/api-cevex${parsed.pathname.replace(/\/$/, "")}`;
  } catch {
    return { ok: false, message: "Bitte eine gültige Cevex-URL eingeben." };
  }

  try {
    // 1. Login-Seite laden & Form-Felder erkennen
    const pageResp = await fetch(proxyBase, {
      method: "GET",
      credentials: "include",
    });
    if (!pageResp.ok) {
      return {
        ok: false,
        needsTextFallback: true,
        message: `Cevex antwortete mit HTTP ${pageResp.status}.`,
      };
    }

    const html = await pageResp.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const form = doc.querySelector("form");

    if (!form) {
      // Falls bereits Noten im Text stehen, direkt parsen
      const bodyText = doc.body?.innerText ?? doc.body?.textContent ?? "";
      const parsedNotes = parseCevexText(bodyText, existingNoten);
      if (parsedNotes.entries.length > 0) {
        return {
          ok: true,
          message: `${parsedNotes.entries.length} neue Note(n) synchronisiert!`,
          entries: parsedNotes.entries,
          klausuren: parsedNotes.klausuren,
        };
      }
      return {
        ok: false,
        needsTextFallback: true,
        message:
          "Kein direktes Login-Formular gefunden – bitte Text-Import nutzen oder die native Tauri-App verwenden.",
      };
    }

    // 2. Formular-Felder füllen & per POST absenden
    const body = new URLSearchParams();
    const inputs = Array.from(form.querySelectorAll("input"));
    let userSet = false;
    let passSet = false;
    for (const inp of inputs) {
      const name = inp.getAttribute("name");
      if (!name) continue;
      const type = (inp.getAttribute("type") ?? "text").toLowerCase();
      if (type === "password" && !passSet) {
        body.set(name, password);
        passSet = true;
      } else if ((type === "text" || type === "email") && !userSet) {
        body.set(name, username.trim());
        userSet = true;
      } else if (type === "hidden") {
        body.set(name, inp.getAttribute("value") ?? "");
      }
    }

    const actionAttr = form.getAttribute("action") ?? "";
    const targetUrl = actionAttr.startsWith("http")
      ? actionAttr.replace("https://homeinfopoint.de", "/api-cevex")
      : `${proxyBase}/${actionAttr.replace(/^\//, "")}`;

    const postResp = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      credentials: "include",
    });

    const resultHtml = await postResp.text();
    const resultDoc = new DOMParser().parseFromString(resultHtml, "text/html");
    const resultText =
      resultDoc.body?.innerText ?? resultDoc.body?.textContent ?? "";

    const parsedNotes = parseCevexText(resultText, existingNoten);
    if (parsedNotes.entries.length > 0) {
      return {
        ok: true,
        message: `${parsedNotes.entries.length} neue Note(n) (${parsedNotes.klausuren} Klausur(en)) synchronisiert!`,
        entries: parsedNotes.entries,
        klausuren: parsedNotes.klausuren,
      };
    }

    const stillOnLogin = Boolean(
      resultDoc.querySelector("input[type='password']")
    );
    if (stillOnLogin) {
      return {
        ok: false,
        needsTextFallback: true,
        message:
          "Die Cevex-Seite nutzt eine mehrstufige Session/JS-Weiterleitung, die im Browser nicht direkt ausgelesen werden kann (oder das Passwort stimmt nicht). Bitte nutze vorerst den Text-Import – in der nativen Tauri-App läuft der Cookie-Sync dann direkt in Rust.",
      };
    }

    return {
      ok: true,
      message: "Verbunden – aktuell keine neuen Noten erkannt.",
    };
  } catch (err) {
    return {
      ok: false,
      needsTextFallback: true,
      message: `Cevex Auto-Sync konnte im Browser nicht abgeschlossen werden: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
