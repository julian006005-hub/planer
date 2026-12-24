import type { StandardPlanSlot, Termin } from "../types/planer";

export type TimelineItem =
  | {
      kind: "lesson";
      key: string;
      slot: StandardPlanSlot;
      notes: Termin[];
    }
  | {
      kind: "break";
      key: string;
      label: "Pause" | "Freistunde";
      start: string;
      ende: string;
      minutes: number;
      notes: Termin[];
    };

export interface DaySlotOption {
  id: string;
  label: string;
  sublabel: string;
  stunde: string;
  start: string;
  ende: string;
  fach: string;
  raum: string;
  kind: "allday" | "lesson" | "range" | "break";
}

const WEEKDAYS_DE = [
  "Sonntag",
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
];

const WEEKDAYS_SHORT_DE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const MONTHS_DE = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

export { MONTHS_DE, WEEKDAYS_SHORT_DE };

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function fromIsoDate(isoDate: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return new Date();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** JS getDay() (0=So..6=Sa) → Python weekday() (0=Mo..6=So) */
export function toPlanWeekdayKey(date: Date): string {
  const jsDay = date.getDay();
  return String(jsDay === 0 ? 6 : jsDay - 1);
}

export function formatGermanFullDate(date: Date): string {
  return `${WEEKDAYS_DE[date.getDay()]}, ${date.getDate()}. ${MONTHS_DE[date.getMonth()]}`;
}

function toMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function slotMatchesTermin(slot: StandardPlanSlot, t: Termin): boolean {
  if (t.start && t.ende) {
    const sStart = toMinutes(slot.start);
    const sEnd = toMinutes(slot.ende);
    const tStart = toMinutes(t.start);
    const tEnd = toMinutes(t.ende);
    if (sStart !== null && sEnd !== null && tStart !== null && tEnd !== null) {
      return sStart >= tStart && sStart < tEnd;
    }
  }
  if (t.start && t.start === slot.start) return true;
  if (
    !t.start &&
    t.fach &&
    t.fach.trim().toLowerCase() === slot.fach.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

function compareSlotsChronologically(
  a: StandardPlanSlot,
  b: StandardPlanSlot
): number {
  const ma = toMinutes(a.start) ?? 9999;
  const mb = toMinutes(b.start) ?? 9999;
  if (ma !== mb) return ma - mb;
  return Number(a.stunde || 99) - Number(b.stunde || 99);
}

function deduplicateSlotsForDisplay(slots: StandardPlanSlot[]): StandardPlanSlot[] {
  // Pro (stunde / start) strikt deduplizieren:
  // - Gibt es ein aktives (nicht ausgefallenes) Fach in dieser Stunde, werden alle
  //   Ausfall-Platzhalter ("---"/Entfällt) für genau diesen Slot verworfen → NIE Sport + Ausfall gleichzeitig!
  // - Gibt es nur Ausfälle in diesem Slot, behalten wir genau 1 (bevorzugt mit echtem Fachnamen).
  const bySlot = new Map<string, StandardPlanSlot[]>();
  for (const s of slots) {
    const key =
      normalizeStundeKey(s.stunde, "") ||
      normalizeStundeKey("", s.start) ||
      `${s.start}-${s.ende}`;
    const list = bySlot.get(key) ?? [];
    list.push(s);
    bySlot.set(key, list);
  }

  const clean: StandardPlanSlot[] = [];
  for (const group of bySlot.values()) {
    const active = group.filter((s) => !isLessonCancelled(s));
    if (active.length > 0) {
      const seenActive = new Set<string>();
      for (const a of active) {
        const sig = `${a.start}|${a.ende}|${a.fach.trim().toLowerCase()}`;
        if (!seenActive.has(sig)) {
          seenActive.add(sig);
          clean.push(a);
        }
      }
    } else {
      // Nur Ausfälle vorhanden: genau 1 behalten, bevorzugt den mit echtem Fachnamen!
      const withName = group.find(
        (g) => g.fach.trim() !== "" && g.fach.trim() !== "---"
      );
      clean.push(withName ?? group[0]);
    }
  }

  return clean.sort(compareSlotsChronologically);
}

/**
 * Erzeugt die gefilterte Tages-Zeitleiste inkl. automatischer Pausen/Freistunden
 * und zugeordneter Termin-Bemerkungen.
 */
export function buildDayTimeline(
  slots: StandardPlanSlot[],
  dayTermine: Termin[],
  hiddenCourses: string[]
): TimelineItem[] {
  // Wichtig: Groß-/Kleinschreibung trennt in der Oberstufe LK (z. B. "MA1") von GK (z. B. "ma1")!
  const hidden = new Set(hiddenCourses.map((c) => c.trim()));
  const filtered = deduplicateSlotsForDisplay(
    slots.filter((s) => {
      const f = (s.fach ?? "").trim();
      if (f && f !== "---" && hidden.has(f)) return false;
      return isLessonCancelled(s) || !hidden.has(f);
    })
  );

  const timeline: TimelineItem[] = [];
  let lastEndMin: number | null = null;
  let lastEndStr = "";

  for (const slot of filtered) {
    const startMin = toMinutes(slot.start);
    const endMin = toMinutes(slot.ende);

    if (lastEndMin !== null && startMin !== null && startMin > lastEndMin) {
      const gap = startMin - lastEndMin;
      if (gap >= 5) {
        const label = gap >= 35 ? "Freistunde" : "Pause";
        const notes = dayTermine.filter(
          (t) => t.start && t.start === lastEndStr
        );
        timeline.push({
          kind: "break",
          key: `break-${lastEndStr}-${slot.start}`,
          label,
          start: lastEndStr,
          ende: slot.start,
          minutes: gap,
          notes,
        });
      }
    }

    const notes = dayTermine.filter((t) => slotMatchesTermin(slot, t));

    timeline.push({
      kind: "lesson",
      key: `lesson-${slot.stunde}-${slot.start}-${slot.fach}`,
      slot,
      notes,
    });

    if (endMin !== null && (lastEndMin === null || endMin > lastEndMin)) {
      lastEndMin = endMin;
      lastEndStr = slot.ende;
    }
  }

  return timeline;
}

const SUBJECT_CODE_MAP: Record<string, string> = {
  ma: "Mathe",
  de: "Deutsch",
  en: "Englisch",
  ch: "Chemie",
  bi: "Biologie",
  ph: "Physik",
  if: "Informatik",
  in: "Informatik",
  ge: "Geschichte",
  sk: "Sozialkunde",
  pw: "Politik",
  kr: "Religion",
  ev: "Religion",
  et: "Ethik",
  ku: "Kunst",
  mu: "Musik",
  sp: "Sport",
  wr: "Wirtschaft",
  ek: "Erdkunde",
  fr: "Französisch",
  la: "Latein",
  ru: "Russisch",
  sf: "Seminarfach",
  it: "IT",
  psy: "Psychologie",
  phi: "Philosophie",
  ast: "Astronomie",
  dg: "Darst. Gest.",
};

/**
 * Formatiert Kurskürzel wie "MA1" → { name: "Mathe", level: "LK" }
 * oder "en2" → { name: "Englisch", level: "GK" }.
 * Unbekannte zukünftige Fächer bleiben sauber lesbar.
 */
export function formatCourseDisplay(raw: string): {
  name: string;
  level: "LK" | "GK" | null;
} {
  const cleaned = raw.trim();
  if (!cleaned) return { name: "", level: null };

  // Schon ausgeschriebene Fachnamen unverändert lassen
  if (cleaned.length > 6 && !/^\d+[A-Za-z]{2}\d*$/.test(cleaned)) {
    return { name: cleaned, level: null };
  }

  // Muster wie "MA1", "en2", "11Sf2", "Sf 1", "if2"
  const match = /^(?:\d{1,2}\s*)?([A-Za-zÄÖÜäöüß]{2,3})\s*\d*$/.exec(cleaned);
  if (!match) {
    return { name: cleaned, level: null };
  }

  const letters = match[1];
  const lower = letters.toLowerCase();
  const mapped = SUBJECT_CODE_MAP[lower];

  let level: "LK" | "GK" | null = null;
  if (letters === letters.toUpperCase()) {
    level = "LK";
  } else if (letters === letters.toLowerCase()) {
    level = "GK";
  }

  if (mapped) {
    return { name: mapped, level };
  }

  const fallback =
    letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
  return { name: fallback, level };
}

export function formatCourseNameOnly(raw: string): string {
  return formatCourseDisplay(raw).name;
}

/**
 * Erzeugt die auswählbaren Stunden, Doppelstunden & Pausen für das Termin-Overlay.
 */
export function buildDaySlotOptions(
  slots: StandardPlanSlot[],
  hiddenCourses: string[]
): DaySlotOption[] {
  const hidden = new Set(hiddenCourses.map((c) => c.trim()));
  const filtered = slots
    .filter((s) => !hidden.has((s.fach ?? "").trim()))
    .sort((a, b) => {
      const cmp = a.start.localeCompare(b.start);
      if (cmp !== 0) return cmp;
      return Number(a.stunde || 99) - Number(b.stunde || 99);
    });

  const options: DaySlotOption[] = [
    {
      id: "allday",
      label: "Ganztägig",
      sublabel: "Keine feste Stunde",
      stunde: "",
      start: "",
      ende: "",
      fach: "Allgemein",
      raum: "",
      kind: "allday",
    },
  ];

  let lastEndMin: number | null = null;
  let lastEndStr = "";

  for (let i = 0; i < filtered.length; i += 1) {
    const s = filtered[i];
    const startMin = toMinutes(s.start);
    const endMin = toMinutes(s.ende);

    if (lastEndMin !== null && startMin !== null && startMin > lastEndMin) {
      const gap = startMin - lastEndMin;
      if (gap >= 5) {
        const label = gap >= 35 ? "Freistunde" : "Pause";
        options.push({
          id: `break-${lastEndStr}-${s.start}`,
          label: `${label} (${lastEndStr}–${s.start})`,
          sublabel: `${gap} Min.`,
          stunde: label,
          start: lastEndStr,
          ende: s.start,
          fach: label,
          raum: "",
          kind: "break",
        });
      }
    }

    options.push({
      id: `lesson-${s.stunde}-${s.start}`,
      label: `${s.stunde}. Stunde · ${formatCourseNameOnly(s.fach)}`,
      sublabel: `${s.start}–${s.ende}${s.raum ? ` · R ${s.raum}` : ""}`,
      stunde: s.stunde,
      start: s.start,
      ende: s.ende,
      fach: formatCourseNameOnly(s.fach),
      raum: s.raum,
      kind: "lesson",
    });

    // Doppelstunde automatisch anbieten, wenn nächster Slot dasselbe Fach ist
    const next = filtered[i + 1];
    if (next && next.fach === s.fach && next.stunde !== s.stunde) {
      options.push({
        id: `range-${s.stunde}-${next.stunde}-${s.start}`,
        label: `${s.stunde}.–${next.stunde}. Stunde · ${formatCourseNameOnly(s.fach)}`,
        sublabel: `${s.start}–${next.ende}${s.raum ? ` · R ${s.raum}` : ""}`,
        stunde: `${s.stunde}-${next.stunde}`,
        start: s.start,
        ende: next.ende,
        fach: formatCourseNameOnly(s.fach),
        raum: s.raum,
        kind: "range",
      });
    }

    if (endMin !== null && (lastEndMin === null || endMin > lastEndMin)) {
      lastEndMin = endMin;
      lastEndStr = s.ende;
    }
  }

  return options;
}

function extractCourseFromInfo(info?: string): string | null {
  if (!info) return null;
  const first = info.trim().split(/\s+/)[0]?.replace(/[^A-Za-zÄÖÜäöüß0-9]/g, "");
  if (!first || first.length < 2 || first.length > 6) return null;
  return /^[A-Za-z]{2,4}\d{1,2}$/.test(first) ? first : null;
}

export function isLessonSelfStudy(slot: StandardPlanSlot): boolean {
  const info = (slot.info ?? "").toLowerCase();
  return (
    info.includes("selbstaufgabe") ||
    info.includes("selbstständig") ||
    info.includes("selbststaendig") ||
    info.includes("selbst.") ||
    info.includes("eigenarbeit") ||
    info.includes("aufgaben vom") ||
    /\beva\b/.test(info)
  );
}

export function isLessonCancelled(slot: StandardPlanSlot): boolean {
  const fach = (slot.fach ?? "").trim();
  const info = (slot.info ?? "").toLowerCase();
  return (
    fach === "---" ||
    fach === "" ||
    info.includes("entfällt") ||
    info.includes("entfall") ||
    info.includes("fällt aus") ||
    info.includes("ausfall") ||
    isLessonSelfStudy(slot)
  );
}

export function getCancellationBadgeLabel(slot: StandardPlanSlot): string {
  return isLessonSelfStudy(slot) ? "Selbstaufgaben" : "Ausfall";
}

function normalizeStundeKey(stunde: string, start: string): string {
  const num = /^\d+$/.exec((stunde ?? "").trim());
  if (num) return `std:${Number(num[0])}`;
  const cleanStart = (start ?? "").trim();
  if (cleanStart) return `t:${cleanStart}`;
  return "";
}

/**
 * Vergleicht den Live-Plan eines Tages mit dem regulären Standard-Plan (gefiltert).
 * - Normalisiert Stundennummern ("01" === "1") und matched zusätzlich nach Startzeit ("07:55").
 * - Stunden, die in VpMobil als "---" / "Entfällt" / "Fällt aus" stehen, lösen ihren echten
 *   Fachnamen aus dem Infotext ("if1 Frau Muster fällt aus") bzw. Standard-Plan auf.
 * - Ausgeblendete Kurse werden auch bei Ausfällen/Selbstaufgaben konsequent ausgefiltert!
 * - Stunden, die im Standard-Plan stehen, aber im Live-Plan komplett fehlen (gestrichen wurden),
 *   werden ebenfalls mit Fachname, Uhrzeit und "Entfällt" eingefügt!
 */
export function mergeLiveWithStandardCancellations(
  liveSlots: StandardPlanSlot[],
  standardSlots: StandardPlanSlot[],
  hiddenCourses: string[]
): StandardPlanSlot[] {
  // Groß-/Kleinschreibung strikt beibehalten ("MA1" LK vs. "ma1" GK)!
  const hidden = new Set(hiddenCourses.map((c) => c.trim()));
  const filteredStd = standardSlots.filter((s) => {
    const f = (s.fach ?? "").trim();
    return f !== "" && f !== "---" && !hidden.has(f);
  });

  const stdByKey = new Map<string, StandardPlanSlot>();
  for (const s of filteredStd) {
    const k1 = normalizeStundeKey(s.stunde, "");
    const k2 = normalizeStundeKey("", s.start);
    if (k1 && !stdByKey.has(k1)) stdByKey.set(k1, s);
    if (k2 && !stdByKey.has(k2)) stdByKey.set(k2, s);
  }

  // Live-Slots filtern: echten Kursnamen ermitteln & ausgeblendete Kurse (auch bei Ausfall/Selbst.) entfernen!
  const filteredLive: StandardPlanSlot[] = [];
  for (const s of liveSlots) {
    const rawFach = (s.fach ?? "").trim();
    const cancelled = isLessonCancelled(s);
    const stdMatch =
      stdByKey.get(normalizeStundeKey(s.stunde, "")) ??
      stdByKey.get(normalizeStundeKey("", s.start));
    const resolvedFach =
      rawFach && rawFach !== "---"
        ? rawFach
        : extractCourseFromInfo(s.info) ?? stdMatch?.fach ?? "";

    if (resolvedFach && hidden.has(resolvedFach.trim())) {
      continue;
    }
    if (!resolvedFach && !cancelled) {
      continue;
    }

    if (cancelled) {
      filteredLive.push({
        ...s,
        fach: resolvedFach || rawFach,
        raum: s.raum || stdMatch?.raum || "",
        lehrer: s.lehrer || stdMatch?.lehrer || "",
        start: s.start || stdMatch?.start || "",
        ende: s.ende || stdMatch?.ende || "",
        info: s.info || "Entfällt",
        geaendert: true,
      });
    } else {
      filteredLive.push({ ...s, fach: resolvedFach });
    }
  }

  if (filteredStd.length === 0) {
    return filteredLive.sort(compareSlotsChronologically);
  }

  // Alle im Live-Plan (inkl. ausgeblendeter Fächer) belegten Stunden bestimmen
  const liveKeys = new Set<string>();
  const allLiveByKey = new Map<string, StandardPlanSlot[]>();
  for (const s of liveSlots) {
    for (const k of [normalizeStundeKey(s.stunde, ""), normalizeStundeKey("", s.start)]) {
      if (!k) continue;
      liveKeys.add(k);
      const list = allLiveByKey.get(k) ?? [];
      list.push(s);
      allLiveByKey.set(k, list);
    }
  }

  const result: StandardPlanSlot[] = [...filteredLive];
  const addedKeys = new Set<string>();

  for (const std of filteredStd) {
    const k1 = normalizeStundeKey(std.stunde, "");
    const k2 = normalizeStundeKey("", std.start);
    const hasMatch = (k1 && liveKeys.has(k1)) || (k2 && liveKeys.has(k2));

    if (!hasMatch) {
      // Fehlt komplett im Live-Plan → als Ausfall mit echtem Fachnamen & Uhrzeit anzeigen!
      const dedupeKey = k1 || k2;
      if (!addedKeys.has(dedupeKey)) {
        addedKeys.add(dedupeKey);
        result.push({
          ...std,
          info: "Entfällt",
          geaendert: true,
        });
      }
      continue;
    }

    // Falls es in filteredLive schon eine aktive Stunde mit diesem Slot gibt, nichts doppeln.
    // Falls im Raw-Live-Plan für diesen Slot NUR ausgeblendete Kurse oder nur Ausfälle stehen:
    const activeInFiltered = filteredLive.some(
      (ls) =>
        !isLessonCancelled(ls) &&
        ((k1 && normalizeStundeKey(ls.stunde, "") === k1) ||
          (k2 && normalizeStundeKey("", ls.start) === k2))
    );
    const cancelledInFiltered = filteredLive.some(
      (ls) =>
        isLessonCancelled(ls) &&
        ((k1 && normalizeStundeKey(ls.stunde, "") === k1) ||
          (k2 && normalizeStundeKey("", ls.start) === k2))
    );

    if (!activeInFiltered && !cancelledInFiltered) {
      const rawAtSlot = [
        ...(k1 ? allLiveByKey.get(k1) ?? [] : []),
        ...(k2 ? allLiveByKey.get(k2) ?? [] : []),
      ];
      // Hat der Schüler sein reguläres Fach hier NICHT mehr im Live-Plan, ist seine Stunde ausgefallen
      const ownStillPresent = rawAtSlot.some(
        (ls) => ls.fach.trim().toLowerCase() === std.fach.trim().toLowerCase()
      );
      if (!ownStillPresent) {
        const dedupeKey = k1 || k2;
        if (!addedKeys.has(dedupeKey)) {
          addedKeys.add(dedupeKey);
          result.push({
            ...std,
            info: "Entfällt",
            geaendert: true,
          });
        }
      }
    }
  }

  return deduplicateSlotsForDisplay(result);
}

export interface CancellationSummary {
  dateIso: string;
  dayLabel: string;
  headline: string;
  detail: string;
}

function describeCancelledLessons(list: StandardPlanSlot[]): string {
  return list
    .map((c) => {
      const name = formatCourseNameOnly(c.fach);
      const kind = isLessonSelfStudy(c) ? " (Selbstaufgaben)" : "";
      const fachPart = name && name !== "---" ? ` ${name}` : "";
      return `${c.stunde}. Std${fachPart}${kind}`;
    })
    .join(", ");
}

/**
 * Erkennt aus den gefilterten Live-Stunden eines Tages automatisch,
 * ob man länger schlafen kann, früher Schluss hat oder Stunden ausfallen.
 */
export function detectCancellationNotice(
  slots: StandardPlanSlot[],
  hiddenCourses: string[],
  dateIso: string,
  dayLabel: string
): CancellationSummary | null {
  const hidden = new Set(hiddenCourses);
  const relevant = slots
    .filter((s) => {
      const f = (s.fach ?? "").trim();
      return f === "---" || isLessonCancelled(s) || !hidden.has(f);
    })
    .sort(compareSlotsChronologically);

  if (relevant.length === 0) return null;

  const cancelled = relevant.filter(isLessonCancelled);
  if (cancelled.length === 0) return null;

  const active = relevant.filter((s) => !isLessonCancelled(s));

  if (active.length === 0) {
    return {
      dateIso,
      dayLabel,
      headline: `${dayLabel}: komplett frei`,
      detail: `${describeCancelledLessons(cancelled)}.`,
    };
  }

  const firstActiveStart = active[0].start;
  const lastActiveEnd = active[active.length - 1].ende;

  const cancelledStart = cancelled.filter(
    (c) => (toMinutes(c.start) ?? 0) < (toMinutes(firstActiveStart) ?? 0)
  );
  const cancelledEnd = cancelled.filter(
    (c) => (toMinutes(c.start) ?? 0) >= (toMinutes(lastActiveEnd) ?? 0)
  );

  if (cancelledStart.length > 0 && cancelledEnd.length === 0) {
    return {
      dateIso,
      dayLabel,
      headline: `${dayLabel} länger schlafen`,
      detail: `${describeCancelledLessons(cancelledStart)} – Start erst um ${firstActiveStart} Uhr.`,
    };
  }

  if (cancelledEnd.length > 0 && cancelledStart.length === 0) {
    return {
      dateIso,
      dayLabel,
      headline: `${dayLabel} früher Schluss`,
      detail: `${describeCancelledLessons(cancelledEnd)} – Ende um ${lastActiveEnd} Uhr.`,
    };
  }

  if (cancelledStart.length > 0 && cancelledEnd.length > 0) {
    return {
      dateIso,
      dayLabel,
      headline: `${dayLabel} gekürzter Schultag`,
      detail: `Unterricht ${firstActiveStart}–${lastActiveEnd} Uhr · ${describeCancelledLessons(cancelled)}.`,
    };
  }

  return {
    dateIso,
    dayLabel,
    headline: `${dayLabel}: Unterrichtsausfall`,
    detail: `${describeCancelledLessons(cancelled)}.`,
  };
}

export function buildMonthGrid(year: number, monthIndex: number) {
  const firstDay = new Date(year, monthIndex, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Mo=0..So=6
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();

  const cells: { date: Date; inMonth: boolean; iso: string }[] = [];

  for (let i = startOffset - 1; i >= 0; i -= 1) {
    const d = new Date(year, monthIndex, -i);
    cells.push({ date: d, inMonth: false, iso: toIsoDate(d) });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const d = new Date(year, monthIndex, day);
    cells.push({ date: d, inMonth: true, iso: toIsoDate(d) });
  }
  while (cells.length % 7 !== 0) {
    const nextIdx = cells.length - startOffset - daysInMonth + 1;
    const d = new Date(year, monthIndex + 1, nextIdx);
    cells.push({ date: d, inMonth: false, iso: toIsoDate(d) });
  }

  return cells;
}
