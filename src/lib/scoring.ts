import type {
  NoteEntry,
  SubjectSummary,
  Termin,
  WarningItem,
} from "../types/planer";

const EXAM_TYPES = new Set([
  "klausur",
  "klassenarbeit",
  "test",
  "referat",
  "abgabe",
]);

export function punkteZuNote(punkte: number): number {
  return Math.max(1.0, Math.min(6.0, (17.0 - punkte) / 3.0));
}

export function isKlausurEntry(entry: NoteEntry): boolean {
  return (
    entry.typ.toLowerCase().includes("klausur") ||
    entry.bemerkung.toLowerCase().includes("klausur")
  );
}

function weightedAverage(entries: NoteEntry[]): number | null {
  if (entries.length === 0) return null;
  let sum = 0;
  let totalWeight = 0;
  for (const n of entries) {
    const w = n.gewichtung > 0 ? n.gewichtung : 1;
    sum += n.punkte * w;
    totalWeight += w;
  }
  return totalWeight > 0 ? sum / totalWeight : null;
}

/**
 * Oberstufen-Gewichtung wie in PythonProject9/core/storage.py:
 * Klausuren zählen 1/3, Sonstige Leistungen 2/3.
 */
export function getSubjectBreakdown(noten: NoteEntry[], fach: string) {
  const matching = noten
    .filter((n) => n.fach.toLowerCase() === fach.toLowerCase())
    .sort((a, b) => a.datum.localeCompare(b.datum));
  if (matching.length === 0) return null;

  const klausuren = matching.filter(isKlausurEntry);
  const sonstige = matching.filter((n) => !isKlausurEntry(n));

  const klausurAvg = weightedAverage(klausuren);
  const sonstigeAvg = weightedAverage(sonstige);

  let average: number | null = null;
  if (klausurAvg !== null && sonstigeAvg !== null) {
    average = klausurAvg * (1 / 3) + sonstigeAvg * (2 / 3);
  } else {
    average = klausurAvg ?? sonstigeAvg;
  }

  let trend: number | null = null;
  if (matching.length >= 2) {
    const latest = matching[matching.length - 1].punkte;
    const prev = matching[matching.length - 2].punkte;
    trend = latest - prev;
  }

  return {
    average,
    klausurAvg,
    sonstigeAvg,
    count: matching.length,
    trend,
  };
}

export function getSubjectSummaries(
  noten: NoteEntry[],
  warnPunkte: number
): SubjectSummary[] {
  const uniqueSubjects = Array.from(
    new Set(noten.map((n) => n.fach.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, "de"));

  const summaries: SubjectSummary[] = [];
  for (const fach of uniqueSubjects) {
    const breakdown = getSubjectBreakdown(noten, fach);
    if (!breakdown || breakdown.average === null) continue;
    summaries.push({
      fach,
      average: breakdown.average,
      note: punkteZuNote(breakdown.average),
      klausurAvg: breakdown.klausurAvg,
      sonstigeAvg: breakdown.sonstigeAvg,
      count: breakdown.count,
      critical: breakdown.average < warnPunkte,
      trend: breakdown.trend,
    });
  }
  return summaries;
}

export function getOverallAverage(summaries: SubjectSummary[]): number | null {
  if (summaries.length === 0) return null;
  const total = summaries.reduce((acc, s) => acc + s.average, 0);
  return total / summaries.length;
}

export function daysUntil(isoDate: string, today = new Date()): number | null {
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!parsed) return null;
  const target = new Date(
    Number(parsed[1]),
    Number(parsed[2]) - 1,
    Number(parsed[3])
  );
  const startOfToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate()
  );
  return Math.round(
    (target.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24)
  );
}

export function formatShortDate(isoDate: string): string {
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!parsed) return isoDate;
  return `${parsed[3]}.${parsed[2]}.${parsed[1]}`;
}

export function formatCompactDate(isoDate: string): string {
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!parsed) return isoDate;
  return `${parsed[3]}.${parsed[2]}.`;
}

export function formatCountdown(days: number): string {
  if (days === 0) return "Heute";
  if (days === 1) return "Morgen";
  return `in ${days} T.`;
}

export function computeDashboardMetrics(
  termine: Termin[],
  noten: NoteEntry[],
  warnTage: number,
  warnPunkte: number
) {
  const summaries = getSubjectSummaries(noten, warnPunkte);
  const overallAverage = getOverallAverage(summaries);
  const warnings: WarningItem[] = [];

  const sortedTermine = [...termine].sort((a, b) =>
    `${a.datum} ${a.start}`.localeCompare(`${b.datum} ${b.start}`)
  );

  let nextExam: { termin: Termin; days: number } | null = null;

  for (const t of sortedTermine) {
    const typLower = t.typ.toLowerCase();
    const fachLower = (t.fach ?? "").trim().toLowerCase();
    const isRealExam = EXAM_TYPES.has(typLower);
    const isIgnoredFach =
      fachLower === "pause" ||
      fachLower === "freistunde" ||
      fachLower === "allgemein";

    const diff = daysUntil(t.datum);
    if (diff === null || diff < 0) continue;

    // Nächste Klausur / Arbeit: NIEMALS Erinnerungen oder "Pause" anzeigen!
    if (!nextExam && isRealExam && !isIgnoredFach) {
      nextExam = { termin: t, days: diff };
    }

    const isImportant = t.wichtig || isRealExam;
    if (isImportant && diff <= warnTage) {
      const subject = summaries.find(
        (s) => s.fach.toLowerCase() === fachLower
      );
      const stand = subject
        ? ` · Stand ${subject.average.toFixed(1)} Pkt`
        : "";
      warnings.push({
        id: `exam-${t.id}`,
        kind: "exam",
        title: `${t.typ}${!isIgnoredFach && t.fach ? ` · ${t.fach}` : ""}`,
        detail: `${t.titel} (${formatShortDate(t.datum)})${stand}`,
        badge: formatCountdown(diff),
        tone: "highlight",
      });
    }
  }

  for (const s of summaries) {
    if (s.critical) {
      warnings.push({
        id: `grade-${s.fach}`,
        kind: "grade",
        title: `Unter ${warnPunkte.toFixed(1)} Punkten`,
        detail: `${s.fach} steht aktuell bei ${s.average.toFixed(1)} Pkt (~${s.note.toFixed(1)})`,
        badge: `${s.average.toFixed(1)} Pkt`,
        tone: "warn",
      });
    }
  }

  return {
    summaries,
    overallAverage,
    nextExam,
    warnings,
  };
}

export interface TargetRecommendation {
  requiredAvg: number; // Minimal nötiger exakter Schnitt (Halbjahr: ziel-0.49, Endjahr: ziel-0.5)
  alreadyReached: boolean;
  oneSonstige: number | null; // 0..15 falls mit 1 Note machbar
  twoSonstige: number | null; // Ø je Note falls 2 Sonstige nötig
  oneKlausur: number | null; // 0..15 falls mit 1 Klausur machbar
}

/**
 * Berechnet die nötigen nächsten Noten (0–15) für ein gesetztes Ziel.
 * Rundungsregel:
 * - Halbjahr: x,5 wird zur schlechteren Note abgerundet → Ziel z erfordert > z - 0,5 (d.h. z - 0,49)
 * - Endjahr:  x,5 wird zur besseren Note aufgerundet  → Ziel z erfordert >= z - 0,5
 */
export function computeTargetRecommendation(
  noten: NoteEntry[],
  fach: string,
  targetPoints: number,
  period: "halbjahr" | "endjahr"
): TargetRecommendation | null {
  const matching = noten.filter(
    (n) => n.fach.toLowerCase() === fach.toLowerCase()
  );
  if (matching.length === 0) return null;

  const klausuren = matching.filter(isKlausurEntry);
  const sonstige = matching.filter((n) => !isKlausurEntry(n));

  const sumK = klausuren.reduce((a, n) => a + n.punkte * (n.gewichtung || 1), 0);
  const wK = klausuren.reduce((a, n) => a + (n.gewichtung || 1), 0);
  const sumS = sonstige.reduce((a, n) => a + n.punkte * (n.gewichtung || 1), 0);
  const wS = sonstige.reduce((a, n) => a + (n.gewichtung || 1), 0);

  const requiredAvg = Math.max(
    0,
    period === "halbjahr" ? targetPoints - 0.49 : targetPoints - 0.5
  );

  const currentAvg =
    wK > 0 && wS > 0
      ? (sumK / wK) * (1 / 3) + (sumS / wS) * (2 / 3)
      : wK > 0
        ? sumK / wK
        : sumS / wS;

  const alreadyReached =
    period === "halbjahr"
      ? currentAvg > targetPoints - 0.5
      : currentAvg >= targetPoints - 0.5;

  const solveSonstige = (count: number): number | null => {
    // Ziel: ((sumK/wK)*(1/3) + ((sumS + count*x)/(wS + count))*(2/3)) >= requiredAvg
    for (let x = 0; x <= 15; x += 1) {
      const nextS = (sumS + count * x) / (wS + count);
      const nextAvg = wK > 0 ? (sumK / wK) * (1 / 3) + nextS * (2 / 3) : nextS;
      const hit =
        period === "halbjahr"
          ? nextAvg > targetPoints - 0.5
          : nextAvg >= targetPoints - 0.5;
      if (hit) return x;
    }
    return null;
  };

  const solveKlausur = (): number | null => {
    for (let x = 0; x <= 15; x += 1) {
      const nextK = (sumK + x) / (wK + 1);
      const nextAvg = wS > 0 ? nextK * (1 / 3) + (sumS / wS) * (2 / 3) : nextK;
      const hit =
        period === "halbjahr"
          ? nextAvg > targetPoints - 0.5
          : nextAvg >= targetPoints - 0.5;
      if (hit) return x;
    }
    return null;
  };

  // Pro Halbjahr schreibt man genau 1 Klausur (im Endjahr max. 2).
  // Sobald diese schon geschrieben wurde, keine Klausur-Empfehlung mehr anzeigen!
  const maxKlausuren = period === "halbjahr" ? 1 : 2;
  const canSuggestKlausur = klausuren.length < maxKlausuren;

  return {
    requiredAvg,
    alreadyReached,
    oneSonstige: solveSonstige(1),
    twoSonstige: solveSonstige(2),
    oneKlausur: canSuggestKlausur ? solveKlausur() : null,
  };
}

/**
 * Port des Cevex-Text-Parsers aus PythonProject9/core/cloud.py
 * (Tab-getrennte Zeilen im Format DD.MM.YYYY\tPunkte\tBemerkung\tWichtung).
 */
export function parseCevexText(
  rawText: string,
  existingNoten: NoteEntry[]
): { entries: NoteEntry[]; klausuren: number } {
  const existingKeys = new Set(
    existingNoten.map(
      (n) => `${n.fach}|${n.datum}|${Number(n.punkte)}|${n.bemerkung ?? ""}`
    )
  );

  let currentFach: string | null = null;
  const entries: NoteEntry[] = [];
  let klausuren = 0;
  const baseTs = Date.now();

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.toLowerCase().startsWith("datum")) continue;

    // Führende leere Zellen ignorieren (z.B. beim Kopieren aus HTML-Tabellen)
    const cells = line
      .split("\t")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    if (cells.length === 1) {
      const fachMatch = /^[A-Za-zÄÖÜäöüß]{1,4}\s*-\s*(.+)$/.exec(cells[0]);
      if (fachMatch && !/^\d{2}\.\d{2}\.\d{4}/.test(fachMatch[1].trim())) {
        currentFach = fachMatch[1].trim();
        continue;
      }
    }

    if (currentFach && cells.length >= 2 && /^\d{2}\.\d{2}\.\d{4}/.test(cells[0])) {
      const dMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(cells[0]);
      if (!dMatch) continue;
      const datumIso = `${dMatch[3]}-${dMatch[2]}-${dMatch[1]}`;
      const punkte = Number(cells[1].replace(",", "."));
      if (!Number.isFinite(punkte) || punkte < 0 || punkte > 15) continue;

      const bemerkung = cells[2] ?? "";
      const wichtungTxt = cells[3] ?? "";
      const isKlausur =
        wichtungTxt.toLowerCase().includes("klausur") ||
        bemerkung.toLowerCase().includes("klausur");
      const gewichtung = wichtungTxt.toLowerCase().includes("doppelt")
        ? 2.0
        : 1.0;

      const key = `${currentFach}|${datumIso}|${punkte}|${bemerkung}`;
      if (existingKeys.has(key)) continue;

      entries.push({
        id: baseTs + entries.length,
        fach: currentFach,
        punkte,
        gewichtung,
        typ: isKlausur ? "Klausur" : "Sonstige",
        bemerkung,
        datum: datumIso,
        quelle: "Cevex",
      });
      existingKeys.add(key);
      if (isKlausur) klausuren += 1;
    }
  }

  return { entries, klausuren };
}
