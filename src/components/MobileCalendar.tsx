import {
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Plus,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { registerBackHandler } from "../lib/backStack";
import { findHolidayForDate } from "../lib/holidays";
import {
  WEEKDAYS_SHORT_DE,
  buildDayTimeline,
  formatCourseDisplay,
  formatGermanFullDate,
  getCancellationBadgeLabel,
  isLessonCancelled,
  mergeLiveWithStandardCancellations,
  toIsoDate,
  toPlanWeekdayKey,
} from "../lib/schedule";
import { daysUntil, formatCountdown, formatShortDate } from "../lib/scoring";
import type { HolidayEntry, StandardPlanSlot, Termin } from "../types/planer";

export type MobileCalView = "3d" | "5d" | "week";

const IMPORTANT_TYPES = new Set(["klausur", "klassenarbeit", "abgabe", "test"]);
const VIEW_STORAGE_KEY = "planer_mobile_cal_view_v1";

function getIsoWeekNumber(date: Date): number {
  const tmp = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  );
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  return Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function getMonday(anchor: Date): Date {
  const day = anchor.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  return new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() + diff
  );
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function timeToMin(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

function loadSavedView(): MobileCalView {
  try {
    const v = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (v === "3d" || v === "5d" || v === "week") return v;
  } catch {
    // ignore
  }
  return "3d";
}

interface DayColumnData {
  date: Date;
  iso: string;
  weekdayShort: string;
  holidayName: string | null;
  allDay: Termin[];
  timed: Termin[];
  lessons: {
    stunde: string;
    start: string;
    ende: string;
    startMin: number;
    endMin: number;
    slot: StandardPlanSlot;
    cancelled: boolean;
    overlapping: Termin[];
  }[];
  extraTimed: Termin[];
}

interface MobileCalendarProps {
  anchorDate: Date;
  todayIso: string;
  monthsDe: string[];
  termineByDate: Map<string, Termin[]>;
  vpStandardPlan: Record<string, StandardPlanSlot[]>;
  vpLiveDays?: Record<string, StandardPlanSlot[]>;
  vpHiddenCourses: string[];
  cachedHolidays?: HolidayEntry[];
  highlightedTerminId?: number | null;
  onChangeAnchor: (next: Date) => void;
  onOpenNew: (iso: string) => void;
  onOpenEdit: (termin: Termin) => void;
  onOpenDayOverlay: (iso: string) => void;
}

export function MobileCalendar({
  anchorDate,
  todayIso,
  monthsDe,
  termineByDate,
  vpStandardPlan,
  vpLiveDays,
  vpHiddenCourses,
  cachedHolidays,
  highlightedTerminId,
  onChangeAnchor,
  onOpenNew,
  onOpenEdit,
  onOpenDayOverlay,
}: MobileCalendarProps) {
  const [view, setView] = useState<MobileCalView>(loadSavedView);
  const [infoTermin, setInfoTermin] = useState<Termin | null>(null);
  const swipeXRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch {
      // ignore
    }
  }, [view]);

  useEffect(() => {
    if (!infoTermin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInfoTermin(null);
    };
    document.addEventListener("keydown", onKey);
    const unreg = registerBackHandler(() => {
      setInfoTermin(null);
      return true;
    });
    return () => {
      document.removeEventListener("keydown", onKey);
      unreg();
    };
  }, [infoTermin]);

  const displayedDays = useMemo<Date[]>(() => {
    if (view === "3d") {
      return [anchorDate, addDays(anchorDate, 1), addDays(anchorDate, 2)];
    }
    const mon = getMonday(anchorDate);
    if (view === "5d") {
      return Array.from({ length: 5 }, (_, i) => addDays(mon, i));
    }
    return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  }, [anchorDate, view]);

  const columns = useMemo<DayColumnData[]>(() => {
    return displayedDays.map((date) => {
      const iso = toIsoDate(date);
      const jsDay = date.getDay();
      const wdIdx = jsDay === 0 ? 6 : jsDay - 1;
      const isWeekend = jsDay === 0 || jsDay === 6;
      const hol = findHolidayForDate(iso, cachedHolidays);
      const items = termineByDate.get(iso) ?? [];
      const allDay = items.filter(
        (t) => !t.start || !t.ende || (t.endDatum && t.endDatum > t.datum)
      );
      const timed = items.filter(
        (t) => Boolean(t.start && t.ende) && !(t.endDatum && t.endDatum > t.datum)
      );

      const stdSlots = vpStandardPlan[toPlanWeekdayKey(date)] ?? [];
      const liveSlots = vpLiveDays?.[iso];
      const mergedSlots =
        isWeekend || hol
          ? []
          : liveSlots && liveSlots.length > 0
            ? mergeLiveWithStandardCancellations(
                liveSlots,
                stdSlots,
                vpHiddenCourses
              )
            : stdSlots;
      const timeline = buildDayTimeline(mergedSlots, [], vpHiddenCourses);

      const usedIds = new Set<number>();
      const lessons = timeline
        .filter((e): e is Extract<typeof e, { kind: "lesson" }> => e.kind === "lesson")
        .map((e) => {
          const s = e.slot;
          const sMin = timeToMin(s.start);
          const eMin = timeToMin(s.ende);
          const overlapping = timed.filter((t) => {
            if (t.stunde && t.stunde === s.stunde) return true;
            const ts = timeToMin(t.start);
            const te = timeToMin(t.ende);
            return ts >= 0 && te > ts && sMin >= 0 && eMin > sMin && ts < eMin && te > sMin;
          });
          overlapping.forEach((t) => usedIds.add(t.id));
          return {
            stunde: s.stunde,
            start: s.start,
            ende: s.ende,
            startMin: sMin,
            endMin: eMin,
            slot: s,
            cancelled: isLessonCancelled(s),
            overlapping,
          };
        });

      const extraTimed = timed.filter((t) => !usedIds.has(t.id));

      return {
        date,
        iso,
        weekdayShort: WEEKDAYS_SHORT_DE[wdIdx] ?? "",
        holidayName: hol?.name ?? null,
        allDay,
        timed,
        lessons,
        extraTimed,
      };
    });
  }, [
    displayedDays,
    cachedHolidays,
    termineByDate,
    vpStandardPlan,
    vpLiveDays,
    vpHiddenCourses,
  ]);

  // Gemeinsame Stunden-Zeilen für das 3T / 5T Raster (saubere Ausrichtung ohne leere Riesen-Lücken)
  const gridRows = useMemo(() => {
    const map = new Map<string, { stunde: string; start: string; ende: string; sortKey: number }>();
    for (const col of columns) {
      for (const l of col.lessons) {
        const key = l.stunde || l.start;
        if (!map.has(key)) {
          const num = parseInt(l.stunde, 10);
          map.set(key, {
            stunde: l.stunde,
            start: l.start,
            ende: l.ende,
            sortKey: Number.isFinite(num) ? num * 1000 : l.startMin,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.sortKey - b.sortKey);
  }, [columns]);

  const shiftRange = (dir: -1 | 1) => {
    const step = view === "3d" ? 3 : 7;
    onChangeAnchor(addDays(anchorDate, dir * step));
  };

  const weekNum = getIsoWeekNumber(anchorDate);
  const headerMonth = monthsDe[anchorDate.getMonth()] ?? "";
  const headerYear = anchorDate.getFullYear();
  const isCompact5 = view === "5d";

  return (
    <div
      key="calendar-mobile-adaptive"
      className="animate-page-enter mt-4 overflow-hidden rounded-xl border md:hidden"
      style={{
        background: "var(--bg-surface)",
        borderColor: "var(--border)",
        boxShadow: "var(--shadow-card)",
      }}
      onTouchStart={(e) => {
        swipeXRef.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const startX = swipeXRef.current;
        swipeXRef.current = null;
        const endX = e.changedTouches[0]?.clientX;
        if (startX === null || endX === undefined) return;
        const dx = endX - startX;
        if (Math.abs(dx) < 55) return;
        shiftRange(dx < 0 ? 1 : -1);
      }}
    >
      {/* Kompakte Kopfzeile: Monat / KW + Umschalter 3T | 5T | Woche */}
      <div
        className="space-y-2.5 border-b px-3 py-2.5"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div
              className="text-[10px] font-semibold tracking-[0.06em] uppercase"
              style={{ color: "var(--text-muted)" }}
            >
              KW {String(weekNum).padStart(2, "0")}
            </div>
            <div className="truncate text-[15px] font-semibold leading-tight">
              {headerMonth} {headerYear}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => shiftRange(-1)}
              aria-label="Zurück"
              className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors active:bg-[var(--bg-hover)]"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeAnchor(new Date())}
              className="h-8 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors active:bg-[var(--bg-hover)]"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              Heute
            </button>
            <button
              type="button"
              onClick={() => shiftRange(1)}
              aria-label="Weiter"
              className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors active:bg-[var(--bg-hover)]"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div
            className="inline-flex rounded-lg border p-0.5 text-[11.5px] font-medium"
            style={{
              background: "var(--bg-app)",
              borderColor: "var(--border)",
            }}
          >
            {(
              [
                { id: "3d" as const, label: "3 Tage" },
                { id: "5d" as const, label: "5 Tage" },
                { id: "week" as const, label: "Woche" },
              ]
            ).map((opt) => {
              const active = view === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setView(opt.id)}
                  className="rounded-md px-2.5 py-1 transition-all"
                  style={{
                    background: active ? "var(--accent)" : "transparent",
                    color: active ? "#fff" : "var(--text-secondary)",
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onOpenNew(toIsoDate(anchorDate))}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-medium text-white active:opacity-85"
            style={{ background: "var(--accent)" }}
          >
            <Plus className="h-3.5 w-3.5" />
            Eintrag
          </button>
        </div>
      </div>

      {/* === ANSICHT 1 & 2: 3-Tage / 5-Tage Spalten-Raster (Google-Kalender-Stil) === */}
      {view !== "week" && (
        <div>
          {/* Tages-Köpfe */}
          <div
            className="grid border-b"
            style={{
              borderColor: "var(--border)",
              background: "var(--bg-app)",
              gridTemplateColumns: `${isCompact5 ? 30 : 40}px repeat(${columns.length}, minmax(0, 1fr))`,
            }}
          >
            <div />
            {columns.map((col) => {
              const isToday = col.iso === todayIso;
              return (
                <button
                  key={col.iso}
                  type="button"
                  onClick={() => onOpenDayOverlay(col.iso)}
                  className="flex flex-col items-center justify-center border-l py-2 transition-colors active:bg-[var(--bg-hover)]"
                  style={{ borderColor: "var(--border)" }}
                >
                  <span
                    className="text-[10px] font-semibold uppercase"
                    style={{
                      color: isToday ? "var(--accent)" : "var(--text-muted)",
                    }}
                  >
                    {col.weekdayShort}
                  </span>
                  <span
                    className="mt-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] font-semibold tabular-nums"
                    style={{
                      background: isToday ? "var(--accent)" : "transparent",
                      color: isToday ? "#fff" : "var(--text-primary)",
                    }}
                  >
                    {col.date.getDate()}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Ferien / Ganztägige Termine Band */}
          {columns.some((c) => c.holidayName || c.allDay.length > 0) && (
            <div
              className="grid border-b"
              style={{
                borderColor: "var(--border)",
                gridTemplateColumns: `${isCompact5 ? 30 : 40}px repeat(${columns.length}, minmax(0, 1fr))`,
              }}
            >
              <div
                className="flex items-center justify-center px-0.5 text-[9px] font-medium"
                style={{ color: "var(--text-muted)" }}
              >
                {isCompact5 ? "∞" : "Tag"}
              </div>
              {columns.map((col) => (
                <div
                  key={`ad-${col.iso}`}
                  className="flex min-w-0 flex-col gap-1 border-l p-1"
                  style={{ borderColor: "var(--border)" }}
                >
                  {col.holidayName && (
                    <div
                      className="truncate rounded px-1 py-0.5 text-[9.5px] font-semibold"
                      style={{
                        background: "var(--success-soft)",
                        color: "var(--success)",
                      }}
                      title={col.holidayName}
                    >
                      {col.holidayName}
                    </div>
                  )}
                  {col.allDay.map((t) => {
                    const isImp =
                      t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                    const isHi = highlightedTerminId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInfoTermin(t)}
                        className="truncate rounded px-1 py-0.5 text-left text-[9.5px] font-semibold transition-opacity active:opacity-80"
                        style={{
                          background: isImp
                            ? "var(--highlight)"
                            : "var(--accent)",
                          color: "#fff",
                          boxShadow: isHi ? "0 0 0 2px var(--text-primary)" : "none",
                        }}
                      >
                        {t.fach && t.fach !== "Allgemein" ? t.fach : t.titel}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Stunden-Zeilen */}
          {gridRows.length === 0 ? (
            <div
              className="px-4 py-8 text-center text-[12.5px]"
              style={{ color: "var(--text-muted)" }}
            >
              Kein Unterricht in diesem Zeitraum.
            </div>
          ) : (
            <div>
              {gridRows.map((row) => (
                <div
                  key={row.stunde || row.start}
                  className="grid border-b last:border-b-0"
                  style={{
                    borderColor: "var(--border)",
                    gridTemplateColumns: `${isCompact5 ? 30 : 40}px repeat(${columns.length}, minmax(0, 1fr))`,
                  }}
                >
                  {/* Zeit-Achse */}
                  <div
                    className="flex flex-col items-center justify-start px-0.5 pt-2 text-center tabular-nums"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <span className={`${isCompact5 ? "text-[10px]" : "text-[11px]"} font-semibold leading-none`}>
                      {row.stunde ? `${row.stunde}.` : ""}
                    </span>
                    {!isCompact5 && (
                      <span className="mt-1 text-[9.5px] leading-none opacity-80">
                        {row.start}
                      </span>
                    )}
                  </div>

                  {/* Tages-Zellen */}
                  {columns.map((col) => {
                    const cellLesson = col.lessons.find(
                      (l) => (l.stunde || l.start) === (row.stunde || row.start)
                    );
                    if (!cellLesson) {
                      return (
                        <button
                          key={`${col.iso}-${row.stunde}`}
                          type="button"
                          aria-label={`Termin am ${col.iso} hinzufügen`}
                          onClick={() => onOpenNew(col.iso)}
                          className="min-h-[48px] border-l transition-colors active:bg-[var(--bg-subtle)]"
                          style={{ borderColor: "var(--border)" }}
                        />
                      );
                    }

                    const course = formatCourseDisplay(cellLesson.slot.fach);
                    const hasOv = cellLesson.overlapping.length > 0;
                    const primaryTermin = hasOv ? cellLesson.overlapping[0] : null;

                    if (primaryTermin) {
                      const isImp =
                        primaryTermin.wichtig ||
                        IMPORTANT_TYPES.has(primaryTermin.typ.toLowerCase());
                      const isHi = highlightedTerminId === primaryTermin.id;
                      return (
                        <div
                          key={`${col.iso}-${row.stunde}`}
                          className="min-w-0 border-l p-1"
                          style={{ borderColor: "var(--border)" }}
                        >
                          <button
                            type="button"
                            onClick={() => setInfoTermin(primaryTermin)}
                            className="flex h-full min-h-[46px] w-full flex-col justify-between rounded-lg p-1.5 text-left text-white transition-opacity active:opacity-85"
                            style={{
                              background: isImp
                                ? "var(--highlight)"
                                : "var(--accent)",
                              boxShadow: isHi
                                ? "0 0 0 2px var(--text-primary)"
                                : "none",
                            }}
                          >
                            <div
                              className={`line-clamp-2 font-semibold leading-tight ${
                                isCompact5 ? "text-[9.5px]" : "text-[11px]"
                              }`}
                            >
                              {course.name || cellLesson.slot.fach}
                            </div>
                            <div
                              className={`mt-0.5 truncate opacity-90 ${
                                isCompact5 ? "text-[8.5px]" : "text-[10px]"
                              }`}
                            >
                              {primaryTermin.typ}
                              {cellLesson.overlapping.length > 1
                                ? ` +${cellLesson.overlapping.length - 1}`
                                : ""}
                            </div>
                          </button>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={`${col.iso}-${row.stunde}`}
                        className="min-w-0 border-l p-1"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <button
                          type="button"
                          onClick={() => onOpenDayOverlay(col.iso)}
                          className="flex h-full min-h-[44px] w-full flex-col justify-between rounded-lg border p-1.5 text-left transition-colors active:bg-[var(--bg-hover)]"
                          style={{
                            background: cellLesson.cancelled
                              ? "var(--warn-soft)"
                              : "var(--bg-app)",
                            borderColor: cellLesson.cancelled
                              ? "var(--warn-border)"
                              : "var(--border)",
                          }}
                        >
                          <div
                            className={`truncate font-medium leading-tight ${
                              isCompact5 ? "text-[9.5px]" : "text-[11px]"
                            } ${cellLesson.cancelled ? "line-through opacity-80" : ""}`}
                          >
                            {course.name || cellLesson.slot.fach}
                          </div>
                          <div
                            className={`mt-0.5 truncate leading-tight ${
                              isCompact5 ? "text-[8.5px]" : "text-[9.5px]"
                            }`}
                            style={{
                              color: cellLesson.cancelled
                                ? "var(--warn)"
                                : "var(--text-muted)",
                              fontWeight: cellLesson.cancelled ? 600 : 400,
                            }}
                          >
                            {cellLesson.cancelled
                              ? isCompact5
                                ? "Ausf."
                                : getCancellationBadgeLabel(cellLesson.slot)
                              : cellLesson.slot.raum
                                ? `R ${cellLesson.slot.raum}`
                                : ""}
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Extra zeitliche Termine außerhalb von Schulstunden */}
          {columns.some((c) => c.extraTimed.length > 0) && (
            <div
              className="space-y-1.5 border-t px-3 py-2.5"
              style={{ borderColor: "var(--border)" }}
            >
              <div
                className="text-[10px] font-semibold tracking-[0.05em] uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Weitere Termine
              </div>
              {columns.flatMap((col) =>
                col.extraTimed.map((t) => {
                  const isImp =
                    t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                  const isHi = highlightedTerminId === t.id;
                  return (
                    <button
                      key={`ex-${t.id}`}
                      type="button"
                      onClick={() => setInfoTermin(t)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[12px]"
                      style={{
                        background: isImp
                          ? "var(--highlight-soft)"
                          : "var(--accent-soft)",
                        borderColor: isHi
                          ? "var(--text-primary)"
                          : isImp
                            ? "var(--highlight-border)"
                            : "var(--accent-border)",
                      }}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {col.weekdayShort} {col.date.getDate()}. · {t.typ}: {t.titel}
                      </span>
                      <span
                        className="shrink-0 text-[11px] tabular-nums"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {t.start}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* === ANSICHT 3: Wochenkarten-Stack (Entwurf C) === */}
      {view === "week" && (
        <div className="space-y-2 p-3">
          {columns
            .filter((col, idx) => idx < 5 || col.allDay.length > 0 || col.timed.length > 0)
            .map((col) => {
              const isToday = col.iso === todayIso;
              const allItems = [...col.allDay, ...col.timed];
              const cancelledCount = col.lessons.filter((l) => l.cancelled).length;
              return (
                <div
                  key={`wk-${col.iso}`}
                  className="rounded-xl border p-3"
                  style={{
                    background: isToday ? "var(--accent-soft)" : "var(--bg-app)",
                    borderColor: isToday ? "var(--accent-border)" : "var(--border)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenDayOverlay(col.iso)}
                      className="min-w-0 text-left"
                    >
                      <span
                        className="text-[13px] font-semibold"
                        style={{ color: isToday ? "var(--accent)" : "var(--text-primary)" }}
                      >
                        {formatGermanFullDate(col.date)}
                        {isToday ? " · Heute" : ""}
                      </span>
                    </button>
                    <span
                      className="shrink-0 text-[11px] font-medium tabular-nums"
                      style={{ color: "var(--text-muted)" }}
                    >
                      {col.holidayName
                        ? col.holidayName
                        : col.lessons.length > 0
                          ? `${col.lessons.length} Std.${cancelledCount > 0 ? ` · ${cancelledCount} Ausf.` : ""}`
                          : "Frei"}
                    </span>
                  </div>

                  {allItems.length > 0 ? (
                    <div className="mt-2 space-y-1.5">
                      {allItems.map((t) => {
                        const isImp =
                          t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                        const isHi = highlightedTerminId === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setInfoTermin(t)}
                            className="flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[12px] transition-colors active:bg-[var(--bg-hover)]"
                            style={{
                              background: "var(--bg-surface)",
                              borderColor: isHi
                                ? "var(--accent)"
                                : isImp
                                  ? "var(--highlight-border)"
                                  : "var(--border)",
                            }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                  style={{
                                    background: isImp
                                      ? "var(--highlight-soft)"
                                      : "var(--accent-soft)",
                                    color: isImp
                                      ? "var(--highlight)"
                                      : "var(--accent)",
                                  }}
                                >
                                  {t.typ}
                                </span>
                                <span className="truncate font-medium">
                                  {t.fach && t.fach !== "Allgemein"
                                    ? `${t.fach} · ${t.titel}`
                                    : t.titel}
                                </span>
                              </div>
                            </div>
                            <span
                              className="shrink-0 text-[11px] tabular-nums"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {t.start || "Tag"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    !col.holidayName && (
                      <div
                        className="mt-1 text-[11.5px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        Keine besonderen Termine.
                      </div>
                    )
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* Nur-Lesen-Detail-Modal per Portal IMMER exakt mittig im Handy-Viewport! */}
      {infoTermin &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="animate-fade-in fixed inset-0 z-[120] flex items-center justify-center p-4"
            style={{
              background: "rgba(0, 0, 0, 0.48)",
              backdropFilter: "blur(3px)",
            }}
            onClick={() => setInfoTermin(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Termin-Details"
              onClick={(e) => e.stopPropagation()}
              className="animate-slide-up-soft w-full max-w-md overflow-hidden rounded-2xl border"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-strong)",
                boxShadow: "var(--shadow-pop)",
              }}
            >
              <div className="planer-accent-strip" />
              <div className="space-y-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                      <span
                        className="rounded-md px-2 py-0.5 font-semibold"
                        style={{
                          background: "var(--highlight-soft)",
                          color: "var(--highlight)",
                        }}
                      >
                        {infoTermin.typ}
                      </span>
                      {(() => {
                        const d = daysUntil(infoTermin.datum);
                        return d !== null ? (
                          <span
                            className="font-medium tabular-nums"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {formatCountdown(d)}
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <h2 className="mt-2 break-words text-[19px] font-semibold tracking-[-0.02em] leading-tight">
                      {infoTermin.fach && infoTermin.fach !== "Allgemein"
                        ? infoTermin.fach
                        : infoTermin.titel}
                    </h2>
                    {infoTermin.fach &&
                      infoTermin.fach !== "Allgemein" &&
                      infoTermin.titel &&
                      infoTermin.titel !== infoTermin.fach && (
                        <p
                          className="mt-0.5 break-words text-[13px]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {infoTermin.titel}
                        </p>
                      )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setInfoTermin(null)}
                    aria-label="Schließen"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div
                    className="rounded-xl border px-3 py-2.5"
                    style={{
                      background: "var(--bg-app)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div
                      className="flex items-center gap-1 text-[10px] font-semibold uppercase"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <Clock className="h-3 w-3" />
                      Wann
                    </div>
                    <div className="mt-1 text-[12.5px] font-medium tabular-nums">
                      {formatShortDate(infoTermin.datum)}
                      {infoTermin.start ? ` · ${infoTermin.start}` : ""}
                    </div>
                  </div>
                  <div
                    className="rounded-xl border px-3 py-2.5"
                    style={{
                      background: "var(--bg-app)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <div
                      className="flex items-center gap-1 text-[10px] font-semibold uppercase"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <MapPin className="h-3 w-3" />
                      Stunde &amp; Raum
                    </div>
                    <div className="mt-1 text-[12.5px] font-medium">
                      {[
                        infoTermin.stunde && infoTermin.stunde !== "Zeit"
                          ? `${infoTermin.stunde}. Std.`
                          : "",
                        infoTermin.raum ? `R ${infoTermin.raum}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </div>
                  </div>
                </div>

                <div
                  className="rounded-xl border p-3"
                  style={{
                    background: "var(--bg-app)",
                    borderColor: "var(--border)",
                  }}
                >
                  <div
                    className="text-[10px] font-semibold uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Notizen
                  </div>
                  <p
                    className="mt-1 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed"
                    style={{
                      color: infoTermin.notiz
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                    }}
                  >
                    {infoTermin.notiz || "Keine Notizen hinterlegt."}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setInfoTermin(null)}
                    className="rounded-lg border px-3 py-1.5 text-[12px] font-medium"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    Schließen
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const t = infoTermin;
                      setInfoTermin(null);
                      onOpenEdit(t);
                    }}
                    className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-white"
                    style={{ background: "var(--accent)" }}
                  >
                    Bearbeiten
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
