import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coffee,
  EyeOff,
  GripVertical,
  LayoutGrid,
  MapPin,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CleanSelect } from "../components/CleanSelect";
import { registerBackHandler } from "../lib/backStack";
import {
  buildDayTimeline,
  formatCourseDisplay,
  formatGermanFullDate,
  getCancellationBadgeLabel,
  isLessonCancelled,
  mergeLiveWithStandardCancellations,
  toIsoDate,
  toPlanWeekdayKey,
} from "../lib/schedule";
import { findHolidayForDate } from "../lib/holidays";
import {
  computeDashboardMetrics,
  daysUntil,
  formatCountdown,
  formatShortDate,
  punkteZuNote,
} from "../lib/scoring";
import { usePlaner } from "../store/usePlanerStore";
import type {
  DashboardFocusConfig,
  DashboardModuleId,
  DashboardWidgetConfig,
  PageId,
} from "../types/planer";

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
  onSelectSubject?: (fach: string) => void;
  onSelectTermin?: (terminId: number) => void;
  onShowTerminInCalendar?: (terminId: number) => void;
}

const WIDGET_LABELS: Record<DashboardModuleId, string> = {
  kpi_avg: "Gesamtschnitt",
  kpi_focus: "Fokus / Klausur",
  kpi_warn: "Warnungen-Zähler",
  warnings: "Hinweise & Warnungen",
  subjects: "Fächer-Überblick",
  today: "Heute im Plan",
};

const DEFAULT_WIDGETS: DashboardWidgetConfig[] = [
  { id: "kpi_avg", span: 4, visible: true },
  { id: "kpi_focus", span: 4, visible: true },
  { id: "kpi_warn", span: 4, visible: true },
  { id: "warnings", span: 7, visible: true },
  { id: "subjects", span: 7, visible: true },
  { id: "today", span: 5, visible: true },
];

function spanToGridClass(span: number): string {
  const clamped = Math.max(3, Math.min(12, Math.round(span)));
  switch (clamped) {
    case 3:
      return "col-span-12 sm:col-span-6 lg:col-span-3";
    case 4:
      return "col-span-12 sm:col-span-6 lg:col-span-4";
    case 5:
      return "col-span-12 lg:col-span-5";
    case 6:
      return "col-span-12 md:col-span-6";
    case 7:
      return "col-span-12 lg:col-span-7";
    case 8:
      return "col-span-12 lg:col-span-8";
    case 9:
      return "col-span-12 lg:col-span-9";
    case 10:
      return "col-span-12 lg:col-span-10";
    case 11:
      return "col-span-12 lg:col-span-11";
    default:
      return "col-span-12";
  }
}

const FOCUS_MODES: { value: DashboardFocusConfig["mode"]; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "reminder", label: "Erinnerung" },
  { value: "subject", label: "Fach" },
  { value: "type", label: "Typ" },
  { value: "custom", label: "Eigener Text" },
];

const TYPE_OPTIONS = [
  { value: "Klausur", label: "Klausur" },
  { value: "Test", label: "Test" },
  { value: "Abgabe", label: "Abgabe" },
  { value: "Referat", label: "Referat" },
  { value: "Hausaufgabe", label: "Hausaufgabe" },
  { value: "Veranstaltung", label: "Veranstaltung" },
  { value: "Erinnerung", label: "Erinnerung" },
  { value: "Bemerkung", label: "Bemerkung" },
];

function getNextLabelForType(typ: string): string {
  switch (typ.trim().toLowerCase()) {
    case "klausur":
    case "klassenarbeit":
      return "Nächste Klausur";
    case "test":
      return "Nächster Test";
    case "referat":
      return "Nächstes Referat";
    case "hausaufgabe":
      return "Nächste Hausaufgabe";
    case "abgabe":
      return "Nächste Abgabe";
    case "erinnerung":
      return "Nächste Erinnerung";
    case "bemerkung":
      return "Nächste Bemerkung";
    case "veranstaltung":
      return "Nächste Veranstaltung";
    default:
      return typ.trim() ? `Nächster Termin · ${typ.trim()}` : "Nächster Termin";
  }
}

export function DashboardPage({
  onNavigate,
  onSelectSubject,
  onSelectTermin,
  onShowTerminInCalendar,
}: DashboardPageProps) {
  const { data, isPreviewData, updateSetting, showToast } = usePlaner();
  const {
    warn_tage_arbeit,
    warn_notenpunkte,
    vp_standard_plan,
    vp_hidden_courses,
    dashboard_focus,
    dashboard_widgets,
  } = data.einstellungen;

  const focus: DashboardFocusConfig = dashboard_focus ?? { mode: "auto" };

  const widgets: DashboardWidgetConfig[] = useMemo(() => {
    if (
      Array.isArray(dashboard_widgets) &&
      dashboard_widgets.length === DEFAULT_WIDGETS.length
    ) {
      return dashboard_widgets;
    }
    return DEFAULT_WIDGETS;
  }, [dashboard_widgets]);

  const isDefaultLayout = useMemo(() => {
    return widgets.every((w, i) => {
      const def = DEFAULT_WIDGETS[i];
      return (
        w.id === def.id &&
        w.span === def.span &&
        w.visible === def.visible &&
        !w.minHeight
      );
    });
  }, [widgets]);

  const [focusOpen, setFocusOpen] = useState(false);
  const [infoTerminId, setInfoTerminId] = useState<number | null>(null);
  const [arrangeMode, setArrangeMode] = useState(false);
  const [draggingId, setDraggingId] = useState<DashboardModuleId | null>(null);
  const [dragOverId, setDragOverId] = useState<DashboardModuleId | null>(null);
  const [ghostDrag, setGhostDrag] = useState<{
    id: DashboardModuleId;
    x: number;
    y: number;
  } | null>(null);
  const [resizingState, setResizingState] = useState<{
    id: DashboardModuleId;
    span: number;
    height: number;
  } | null>(null);

  const widgetsRef = useRef(widgets);
  widgetsRef.current = widgets;

  const popoverRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setFocusOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [focusOpen]);

  useEffect(() => {
    if (infoTerminId === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInfoTerminId(null);
    };
    document.addEventListener("keydown", onKey);
    const unreg = registerBackHandler(() => {
      setInfoTerminId(null);
      return true;
    });
    return () => {
      document.removeEventListener("keydown", onKey);
      unreg();
    };
  }, [infoTerminId]);

  const infoTermin = useMemo(
    () =>
      infoTerminId !== null
        ? data.termine.find((t) => t.id === infoTerminId) ?? null
        : null,
    [infoTerminId, data.termine]
  );

  const today = useMemo(() => new Date(), []);
  const todayIso = toIsoDate(today);

  const metrics = useMemo(
    () =>
      computeDashboardMetrics(
        data.termine,
        data.noten,
        warn_tage_arbeit,
        warn_notenpunkte
      ),
    [data.termine, data.noten, warn_tage_arbeit, warn_notenpunkte]
  );

  // "Wichtige Hinweise & Warnungen": nächste 2–3 anstehende Termine + aktive Unterkurs-Warnungen
  const upcomingDayHints = useMemo(() => {
    const future = data.termine
      .map((t) => ({ t, diff: daysUntil(t.datum) }))
      .filter(
        (x): x is { t: typeof x.t; diff: number } =>
          x.diff !== null && x.diff >= 1 && x.diff <= Math.max(warn_tage_arbeit, 7)
      )
      .sort((a, b) => {
        if (a.diff !== b.diff) return a.diff - b.diff;
        return (a.t.start || "99:99").localeCompare(b.t.start || "99:99");
      })
      .slice(0, 3);

    const label =
      future.length === 0
        ? "Nächste Tage"
        : future[0].diff === 1
          ? "Ab morgen"
          : `Nächste ${Math.max(warn_tage_arbeit, 7)} T.`;

    return {
      dayLabel: label,
      items: future.map((x) => ({
        termin: x.t,
        badge: formatCountdown(x.diff),
      })),
    };
  }, [data.termine, warn_tage_arbeit]);

  const gradeWarnings = useMemo(
    () => metrics.warnings.filter((w) => w.kind === "grade"),
    [metrics.warnings]
  );

  const totalHintCount = upcomingDayHints.items.length + gradeWarnings.length;

  const allSubjects = useMemo(() => {
    const s = new Set<string>();
    for (const n of data.noten) if (n.fach) s.add(n.fach);
    for (const t of data.termine)
      if (t.fach && t.fach !== "Allgemein" && t.fach !== "Pause") s.add(t.fach);
    return Array.from(s).sort((a, b) => a.localeCompare(b, "de"));
  }, [data.noten, data.termine]);

  const focusCard = useMemo(() => {
    const sortedFuture = [...data.termine]
      .map((t) => ({ termin: t, days: daysUntil(t.datum) }))
      .filter(
        (x): x is { termin: typeof x.termin; days: number } =>
          x.days !== null && x.days >= 0
      )
      .sort((a, b) =>
        `${a.termin.datum} ${a.termin.start}`.localeCompare(
          `${b.termin.datum} ${b.termin.start}`
        )
      );

    if (focus.mode === "custom") {
      return {
        label: focus.customLabel?.trim() || "Mein Fokus",
        badge: null as string | null,
        value: focus.customValue?.trim() || "Frei anpassbar",
        topic: null as string | null,
        meta:
          focus.customSub?.trim() ||
          "Klicke auf das Symbol oben rechts zum Bearbeiten.",
        isReminder: false,
        terminId: null as number | null,
        days: null as number | null,
      };
    }

    if (focus.mode === "reminder") {
      const reminders = sortedFuture.filter(
        (x) =>
          x.termin.typ.toLowerCase() === "erinnerung" || x.termin.wichtig
      );
      const best =
        reminders.find((x) => x.termin.typ.toLowerCase() === "erinnerung") ??
        reminders[0];
      return {
        label: best ? getNextLabelForType(best.termin.typ) : "Nächste Erinnerung",
        badge: best ? formatCountdown(best.days) : null,
        value: best ? best.termin.titel : "Keine Erinnerung",
        topic:
          best && best.termin.fach && best.termin.fach !== "Allgemein"
            ? best.termin.fach
            : null,
        meta: best
          ? `${formatShortDate(best.termin.datum)}${best.termin.start ? ` · ${best.termin.start} Uhr` : ""}`
          : "Alles erledigt – keine offene Erinnerung.",
        isReminder: true,
        terminId: best ? best.termin.id : null,
        days: best ? best.days : null,
      };
    }

    if (focus.mode === "subject" && focus.subject) {
      const match = sortedFuture.find(
        (x) => x.termin.fach.toLowerCase() === focus.subject!.toLowerCase()
      );
      return {
        label: match
          ? `${getNextLabelForType(match.termin.typ)} · ${focus.subject}`
          : `Fokus · ${focus.subject}`,
        badge: match ? formatCountdown(match.days) : null,
        value: match ? match.termin.titel : "Kein Termin",
        topic: match ? match.termin.typ : null,
        meta: match
          ? `${formatShortDate(match.termin.datum)}${match.termin.start ? ` · ${match.termin.start} Uhr` : ""}`
          : `Aktuell nichts Offenes in ${focus.subject}.`,
        isReminder: match?.termin.typ.toLowerCase() === "erinnerung",
        terminId: match ? match.termin.id : null,
        days: match ? match.days : null,
      };
    }

    if (focus.mode === "type" && focus.typeFilter) {
      const match = sortedFuture.find(
        (x) => x.termin.typ.toLowerCase() === focus.typeFilter!.toLowerCase()
      );
      const hasFach =
        match && match.termin.fach && match.termin.fach !== "Allgemein";
      return {
        label: getNextLabelForType(focus.typeFilter),
        badge: match ? formatCountdown(match.days) : null,
        value: match
          ? hasFach
            ? match.termin.fach
            : match.termin.titel
          : "Keine geplant",
        topic: match && hasFach ? match.termin.titel : null,
        meta: match
          ? `${formatShortDate(match.termin.datum)}${match.termin.start ? ` · ${match.termin.start} Uhr` : ""}`
          : `Keine offenen Einträge vom Typ „${focus.typeFilter}“.`,
        isReminder: match?.termin.typ.toLowerCase() === "erinnerung",
        terminId: match ? match.termin.id : null,
        days: match ? match.days : null,
      };
    }

    if (metrics.nextExam) {
      const t = metrics.nextExam.termin;
      const hasFach = t.fach && t.fach !== "Allgemein";
      return {
        label: getNextLabelForType(t.typ),
        badge: formatCountdown(metrics.nextExam.days),
        value: hasFach ? t.fach : t.titel,
        topic: hasFach && t.titel && t.titel !== t.fach ? t.titel : null,
        meta: `${formatShortDate(t.datum)}${t.start ? ` · ${t.start} Uhr` : ""}${t.stunde && t.stunde !== "Zeit" ? ` · ${t.stunde}. Std.` : ""}`,
        isReminder: t.typ.toLowerCase() === "erinnerung",
        terminId: t.id,
        days: metrics.nextExam.days,
      };
    }

    return {
      label: "Nächster Termin",
      badge: null,
      value: "Alles frei",
      topic: null,
      meta: "Keine Klausur, kein Test und kein Referat offen.",
      isReminder: false,
      terminId: null,
      days: null,
    };
  }, [focus, data.termine, metrics.nextExam]);

  const previewDay = useMemo(() => {
    const d = new Date(today);
    if (d.getDay() === 6) d.setDate(d.getDate() + 2);
    if (d.getDay() === 0) d.setDate(d.getDate() + 1);
    return d;
  }, [today]);

  const previewIsShifted = toIsoDate(previewDay) !== todayIso;
  const previewIso = toIsoDate(previewDay);
  const previewWeekdayKey = toPlanWeekdayKey(previewDay);
  const previewHoliday = findHolidayForDate(
    previewIso,
    data.einstellungen.cached_holidays
  );

  // Heute im Plan auf der Übersicht: ohne Erinnerungen, aber regulärer/Live-Plan inkl. Ausfällen gefiltert
  const timeline = useMemo(() => {
    if (previewHoliday) return [];
    const live = data.einstellungen.vp_live_days?.[previewIso];
    const stdSlots = vp_standard_plan[previewWeekdayKey] ?? [];
    const slots =
      live && live.length > 0
        ? mergeLiveWithStandardCancellations(live, stdSlots, vp_hidden_courses)
        : stdSlots;
    return buildDayTimeline(slots, [], vp_hidden_courses);
  }, [
    previewHoliday,
    previewIso,
    data.einstellungen.vp_live_days,
    vp_standard_plan,
    previewWeekdayKey,
    vp_hidden_courses,
  ]);

  const overallNote =
    metrics.overallAverage !== null
      ? punkteZuNote(metrics.overallAverage)
      : null;

  const setFocus = (patch: Partial<DashboardFocusConfig>) => {
    updateSetting("dashboard_focus", { ...focus, ...patch });
  };

  const commitWidgets = (next: DashboardWidgetConfig[]) => {
    updateSetting("dashboard_widgets", next);
  };

  const setWidgetVisible = (id: DashboardModuleId, visible: boolean) => {
    commitWidgets(widgets.map((w) => (w.id === id ? { ...w, visible } : w)));
  };

  // Echtes Maus-/Pointer-Resize (Breite auf 12-Spalten-Raster + Höhe in px)
  const startResize = (
    e: React.PointerEvent,
    cfg: DashboardWidgetConfig,
    cardEl: HTMLElement | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore if browser skips capture
    }
    const gridEl = gridRef.current;
    if (!gridEl || !cardEl) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const gridWidth = gridEl.getBoundingClientRect().width;
    const colWidth = gridWidth / 12;
    const startSpan = cfg.span;
    const startHeight = cardEl.getBoundingClientRect().height;

    let latestSpan = startSpan;
    let latestHeight = Math.round(startHeight);

    setResizingState({ id: cfg.id, span: latestSpan, height: latestHeight });

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      latestSpan = Math.max(
        3,
        Math.min(12, Math.round(startSpan + dx / Math.max(40, colWidth)))
      );
      latestHeight = Math.max(108, Math.min(720, Math.round(startHeight + dy)));
      setResizingState({ id: cfg.id, span: latestSpan, height: latestHeight });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizingState(null);
      commitWidgets(
        widgets.map((w) =>
          w.id === cfg.id
            ? { ...w, span: latestSpan, minHeight: latestHeight }
            : w
        )
      );
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const nudgeWidget = (id: DashboardModuleId, delta: -1 | 1) => {
    const next = [...widgets];
    const idx = next.findIndex((w) => w.id === id);
    if (idx === -1) return;
    let target = idx + delta;
    while (target >= 0 && target < next.length && !next[target].visible) {
      target += delta;
    }
    if (target < 0 || target >= next.length) return;
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    commitWidgets(next);
  };

  const visibleWidgets = widgets.filter((w) => w.visible);
  const hiddenWidgets = widgets.filter((w) => !w.visible);

  // Zuverlässiges Pointer-Events Drag-and-Drop (funktioniert in Tauri 2 Windows WebView2!)
  const startWidgetDrag = (e: React.PointerEvent, id: DashboardModuleId) => {
    if (!arrangeMode || resizingState) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let active = false;
    let currentOver: DashboardModuleId | null = null;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!active) {
        if (Math.hypot(dx, dy) < 5) return;
        active = true;
        setDraggingId(id);
      }
      ev.preventDefault();
      setGhostDrag({ id, x: ev.clientX, y: ev.clientY });

      const hit = document
        .elementsFromPoint(ev.clientX, ev.clientY)
        .find((el) => el.hasAttribute("data-dashboard-widget")) as
        | HTMLElement
        | undefined;
      const overId = (hit?.dataset.dashboardWidget as DashboardModuleId) ?? null;
      if (overId !== currentOver) {
        currentOver = overId;
        setDragOverId(overId);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setDraggingId(null);
      setDragOverId(null);
      setGhostDrag(null);
    };

    const onUp = () => {
      if (active && currentOver && currentOver !== id) {
        const next = [...widgetsRef.current];
        const fromIdx = next.findIndex((w) => w.id === id);
        const toIdx = next.findIndex((w) => w.id === currentOver);
        if (fromIdx !== -1 && toIdx !== -1) {
          const [moved] = next.splice(fromIdx, 1);
          next.splice(toIdx, 0, moved);
          commitWidgets(next);
        }
      }
      cleanup();
    };

    const onCancel = () => {
      cleanup();
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const renderArrangeBar = (cfg: DashboardWidgetConfig) => {
    if (!arrangeMode) return null;
    const liveSpan =
      resizingState?.id === cfg.id ? resizingState.span : cfg.span;
    const visIdx = visibleWidgets.findIndex((w) => w.id === cfg.id);
    return (
      <div
        onPointerDown={(e) => startWidgetDrag(e, cfg.id)}
        title="Zum Verschieben ziehen"
        className="flex cursor-grab items-center justify-between gap-2 border-b px-3 py-2 select-none active:cursor-grabbing md:touch-none"
        style={{
          borderColor: "var(--border)",
          background: "var(--bg-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <GripVertical
            className="hidden h-3.5 w-3.5 shrink-0 cursor-grab md:block"
            style={{ color: "var(--accent)" }}
          />
          <span
            className="truncate text-[11.5px] font-semibold"
            style={{ color: "var(--text-secondary)" }}
          >
            {WIDGET_LABELS[cfg.id]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* Touch-freundliche Pfeile für Android/Mobil (kein Scroll-Konflikt!) */}
          <button
            type="button"
            disabled={visIdx <= 0}
            onClick={() => nudgeWidget(cfg.id, -1)}
            aria-label={`${WIDGET_LABELS[cfg.id]} nach oben`}
            className="flex h-7 w-7 items-center justify-center rounded-md border transition-colors disabled:opacity-30 md:hidden"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              color: "var(--text-primary)",
            }}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={visIdx >= visibleWidgets.length - 1}
            onClick={() => nudgeWidget(cfg.id, 1)}
            aria-label={`${WIDGET_LABELS[cfg.id]} nach unten`}
            className="flex h-7 w-7 items-center justify-center rounded-md border transition-colors disabled:opacity-30 md:hidden"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              color: "var(--text-primary)",
            }}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <span
            className="hidden rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums md:inline"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-muted)",
            }}
          >
            {liveSpan}/12
          </span>
          <button
            type="button"
            onClick={() => setWidgetVisible(cfg.id, false)}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--warn-soft)] md:h-6 md:w-6"
            style={{ color: "var(--warn)" }}
            title="Ausblenden"
          >
            <EyeOff className="h-3.5 w-3.5 md:h-3 md:w-3" />
          </button>
        </div>
      </div>
    );
  };

  const renderWidgetInner = (id: DashboardModuleId) => {
    switch (id) {
      case "kpi_avg": {
        const avgVal = metrics.overallAverage;
        const pct = avgVal !== null ? Math.max(0, Math.min(100, (avgVal / 15) * 100)) : 0;
        const limitPct = Math.max(0, Math.min(100, (warn_notenpunkte / 15) * 100));
        const ringR = 31;
        const ringC = 2 * Math.PI * ringR;
        const ringOffset = ringC * (1 - pct / 100);
        const limitAngleRad = ((limitPct / 100) * 360 - 90) * (Math.PI / 180);
        const limitX = 38 + ringR * Math.cos(limitAngleRad);
        const limitY = 38 + ringR * Math.sin(limitAngleRad);
        return (
          <div className="flex flex-1 flex-col overflow-hidden rounded-xl">
            <div className="planer-accent-strip" />
            <div className="flex flex-1 flex-col justify-between p-4">
              {/* Klassisches Balken-Layout (wenn Ring AUS) */}
              <div className="planer-avg-classic-value flex items-center justify-between gap-2">
                <span
                  className="text-[11px] font-medium tracking-[0.04em] uppercase"
                  style={{ color: "var(--text-muted)" }}
                >
                  Gesamtschnitt
                </span>
                {overallNote !== null && (
                  <span
                    className="rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                    style={{
                      background: "var(--accent-soft)",
                      color: "var(--accent)",
                    }}
                  >
                    Note {overallNote.toFixed(1).replace(".", ",")}
                  </span>
                )}
              </div>

              <div className="planer-avg-classic-value mt-2.5 flex items-baseline gap-1.5">
                <span
                  className="text-[18px] font-medium leading-none"
                  style={{ color: "var(--text-muted)" }}
                >
                  Ø
                </span>
                <span className="planer-avg-num text-[32px] font-semibold tracking-[-0.035em] leading-none tabular-nums">
                  {avgVal !== null ? avgVal.toFixed(1).replace(".", ",") : "--"}
                </span>
                <span
                  className="text-[12.5px] font-medium tabular-nums"
                  style={{ color: "var(--text-muted)" }}
                >
                  / 15 Pkt
                </span>
              </div>

              <div
                className="planer-avg-classic-bar relative mt-3 h-[5px] w-full overflow-hidden rounded-full"
                style={{ background: "var(--bg-subtle)" }}
              >
                <div
                  className="planer-bar h-full rounded-full transition-[width] duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ width: `${pct}%`, background: "var(--accent)" }}
                />
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 top-0 w-[1.5px]"
                  style={{
                    left: `${limitPct}%`,
                    background: "var(--warn)",
                    opacity: 0.65,
                  }}
                />
              </div>

              {/* Edles Ring-Layout (wenn Ring AN — kein doppeltes 11,4 mehr!) */}
              <div className="planer-avg-ring-label flex flex-1 items-center justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <span
                    className="block text-[11px] font-medium tracking-[0.04em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Gesamtschnitt
                  </span>
                  {overallNote !== null ? (
                    <div className="planer-avg-num text-[24px] font-semibold tracking-[-0.03em] leading-none tabular-nums">
                      Note {overallNote.toFixed(1).replace(".", ",")}
                    </div>
                  ) : (
                    <div
                      className="text-[16px] font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Noch keine Noten
                    </div>
                  )}
                  <div
                    className="flex items-center gap-1.5 text-[11.5px] tabular-nums"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <span
                      className="inline-block h-1.5 w-1.5 rounded-full"
                      style={{ background: "var(--warn)" }}
                    />
                    <span>Limit: {warn_notenpunkte.toFixed(1).replace(".", ",")} Pkt</span>
                  </div>
                </div>

                <div className="planer-avg-ring-wrap relative h-[76px] w-[76px] shrink-0">
                  <svg
                    viewBox="0 0 76 76"
                    className="h-full w-full"
                    aria-label={
                      avgVal !== null
                        ? `Gesamtschnitt ${avgVal.toFixed(1)} von 15 Punkten`
                        : "Kein Gesamtschnitt"
                    }
                  >
                    <defs>
                      <linearGradient id="planerAvgRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="var(--accent)" />
                        <stop offset="100%" stopColor="var(--highlight)" />
                      </linearGradient>
                    </defs>
                    <circle
                      cx="38"
                      cy="38"
                      r={ringR}
                      fill="none"
                      stroke="var(--slider-track)"
                      strokeWidth="6.5"
                    />
                    <circle
                      cx="38"
                      cy="38"
                      r={ringR}
                      fill="none"
                      stroke="url(#planerAvgRingGrad)"
                      strokeWidth="6.5"
                      strokeLinecap="round"
                      strokeDasharray={ringC}
                      strokeDashoffset={ringOffset}
                      transform="rotate(-90 38 38)"
                      className="planer-avg-ring-svg"
                    />
                    <circle
                      cx={limitX}
                      cy={limitY}
                      r="2.4"
                      fill="var(--warn)"
                      stroke="var(--bg-surface)"
                      strokeWidth="1.2"
                    />
                  </svg>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="planer-avg-num text-[17px] font-bold leading-none tracking-[-0.03em] tabular-nums">
                      {avgVal !== null ? avgVal.toFixed(1).replace(".", ",") : "—"}
                    </span>
                    <span
                      className="mt-0.5 text-[9.5px] font-medium leading-none tabular-nums"
                      style={{ color: "var(--text-muted)" }}
                    >
                      / 15
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      }

      case "kpi_focus": {
        const isClickable = !arrangeMode && focusCard.terminId !== null;
        const handleOpenFocusCard = () => {
          if (arrangeMode || focusOpen) return;
          if (focusCard.terminId !== null) {
            setInfoTerminId(focusCard.terminId);
          }
        };
        return (
          <div
            ref={popoverRef}
            onClick={handleOpenFocusCard}
            role={isClickable ? "button" : undefined}
            tabIndex={isClickable ? 0 : undefined}
            onKeyDown={(e) => {
              if (isClickable && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                handleOpenFocusCard();
              }
            }}
            className={`planer-focus-card group relative flex flex-1 flex-col justify-between overflow-visible transition-all duration-150 ${
              isClickable ? "cursor-pointer rounded-xl hover:bg-[var(--bg-subtle)]/40" : ""
            }`}
          >
            <div className="planer-accent-strip overflow-hidden rounded-t-xl" />
            <div className="flex flex-1 flex-col justify-between p-4">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11px] font-semibold tracking-[0.04em] uppercase"
                  style={{
                    color: focusCard.terminId !== null ? "var(--highlight)" : "var(--text-muted)",
                  }}
                >
                  {focusCard.days !== null && focusCard.days <= 3 ? (
                    <span className="planer-pulse-dot" aria-hidden="true" />
                  ) : null}
                  {focusCard.isReminder ? (
                    <Bell className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{focusCard.label}</span>
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {focusCard.badge && (
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
                      style={{
                        background: "var(--highlight-soft)",
                        color: "var(--highlight)",
                      }}
                    >
                      {focusCard.badge}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFocusOpen((o) => !o);
                    }}
                    title="Fokus-Karte anpassen"
                    className="flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="mt-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="truncate text-[21px] font-semibold tracking-[-0.025em] leading-tight">
                    {focusCard.value}
                  </div>
                  {isClickable && (
                    <ArrowUpRight
                      className="h-4 w-4 shrink-0 opacity-45 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100"
                      style={{ color: "var(--highlight)" }}
                    />
                  )}
                </div>
                {focusCard.topic && (
                  <div
                    className="mt-0.5 truncate text-[13px] font-medium"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {focusCard.topic}
                  </div>
                )}
              </div>

              <div
                className="mt-2.5 flex items-center gap-1.5 truncate text-[12px] tabular-nums"
                style={{ color: "var(--text-muted)" }}
              >
                <Clock className="h-3 w-3 shrink-0 opacity-75" />
                <span className="truncate">{focusCard.meta}</span>
              </div>
            </div>

            {/* Inline Customizer Popover */}
            <div
              onClick={(e) => e.stopPropagation()}
              aria-hidden={!focusOpen}
              className={`absolute left-0 right-0 top-[calc(100%+8px)] z-40 origin-top rounded-xl border p-3.5 transition-all duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                focusOpen
                  ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
                  : "pointer-events-none -translate-y-1.5 scale-[0.98] opacity-0"
              }`}
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border-strong)",
                boxShadow: "var(--shadow-pop)",
              }}
            >
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[12.5px] font-semibold">
                  Karte anpassen
                </span>
                <button
                  type="button"
                  onClick={() => setFocusOpen(false)}
                  className="rounded p-0.5 transition-colors hover:bg-[var(--bg-hover)]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1">
                {FOCUS_MODES.map((m) => {
                  const active = focus.mode === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => {
                        if (m.value === "subject" && !focus.subject) {
                          setFocus({
                            mode: m.value,
                            subject: allSubjects[0] ?? "Mathematik",
                          });
                        } else if (m.value === "type" && !focus.typeFilter) {
                          setFocus({ mode: m.value, typeFilter: "Klausur" });
                        } else {
                          setFocus({ mode: m.value });
                        }
                      }}
                      className={`rounded-lg border px-2 py-1.5 text-[11.5px] font-medium transition-colors ${
                        m.value === "custom" ? "col-span-2" : ""
                      }`}
                      style={{
                        background: active
                          ? "var(--accent-soft)"
                          : "var(--bg-subtle)",
                        borderColor: active
                          ? "var(--accent-border)"
                          : "transparent",
                        color: active
                          ? "var(--accent)"
                          : "var(--text-secondary)",
                      }}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              {focus.mode === "subject" && (
                <div className="mt-3">
                  <label
                    className="mb-1 block text-[11px] font-medium"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Welches Fach anzeigen?
                  </label>
                  <CleanSelect
                    value={focus.subject ?? allSubjects[0] ?? ""}
                    options={allSubjects.map((sub) => ({
                      value: sub,
                      label: sub,
                    }))}
                    onChange={(v) => setFocus({ subject: v })}
                  />
                </div>
              )}

              {focus.mode === "type" && (
                <div className="mt-3">
                  <label
                    className="mb-1 block text-[11px] font-medium"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Welchen Termin-Typ anzeigen?
                  </label>
                  <CleanSelect
                    value={focus.typeFilter ?? "Klausur"}
                    options={TYPE_OPTIONS}
                    onChange={(v) => setFocus({ typeFilter: v })}
                  />
                </div>
              )}

              {focus.mode === "custom" && (
                <div className="mt-3 space-y-2">
                  <input
                    type="text"
                    lang="de"
                    spellCheck={true}
                    placeholder="Überschrift (z. B. Abi-Countdown)"
                    value={focus.customLabel ?? ""}
                    onChange={(e) => setFocus({ customLabel: e.target.value })}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-[12px] outline-none focus:border-[var(--accent)]"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <input
                    type="text"
                    lang="de"
                    spellCheck={true}
                    placeholder="Hauptwert (z. B. 64 Tage)"
                    value={focus.customValue ?? ""}
                    onChange={(e) => setFocus({ customValue: e.target.value })}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-[12px] outline-none focus:border-[var(--accent)]"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <input
                    type="text"
                    lang="de"
                    spellCheck={true}
                    placeholder="Untertitel (optional)"
                    value={focus.customSub ?? ""}
                    onChange={(e) => setFocus({ customSub: e.target.value })}
                    className="w-full rounded-lg border px-2.5 py-1.5 text-[12px] outline-none focus:border-[var(--accent)]"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                      color: "var(--text-primary)",
                    }}
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setFocusOpen(false);
                  showToast("Fokus-Karte gespeichert.", "success");
                }}
                className="mt-3 w-full rounded-lg px-3 py-1.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90"
                style={{ background: "var(--accent)" }}
              >
                Fertig
              </button>
            </div>
          </div>
        );
      }

      case "kpi_warn": {
        const hasLowGrade = gradeWarnings.length > 0;
        const firstLow = hasLowGrade ? gradeWarnings[0] : null;
        const examCount = upcomingDayHints.items.length;
        const summaryLine = hasLowGrade
          ? `${gradeWarnings.length} Fach unter ${warn_notenpunkte.toFixed(1)} Pkt`
          : examCount > 0
            ? `${examCount} ${examCount === 1 ? "Termin" : "Termine"} demnächst`
            : "Alles im grünen Bereich";
        return (
          <div className="flex flex-1 flex-col justify-between p-4">
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-[11px] font-medium tracking-[0.04em] uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Unterkurse &amp; Status
              </span>
              <span
                className="rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                style={{
                  background: hasLowGrade
                    ? "var(--warn-soft)"
                    : "var(--success-soft)",
                  color: hasLowGrade ? "var(--warn)" : "var(--success)",
                }}
              >
                {hasLowGrade ? `${gradeWarnings.length} kritisch` : "OK"}
              </span>
            </div>
            <div className="mt-2.5 truncate text-[19px] font-semibold tracking-[-0.02em] leading-tight">
              {firstLow
                ? firstLow.detail.split(" steht ")[0]
                : examCount > 0
                  ? `${examCount} anstehend`
                  : "Keine Warnung"}
            </div>
            <p
              className="mt-1.5 truncate text-[12px]"
              style={{ color: "var(--text-muted)" }}
            >
              {summaryLine}
            </p>
          </div>
        );
      }

      case "warnings":
        return (
          <>
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: "var(--border)" }}
            >
              <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">
                Wichtige Hinweise &amp; Warnungen
              </h2>
              <span
                className="text-[11.5px] tabular-nums"
                style={{ color: "var(--text-muted)" }}
              >
                {upcomingDayHints.dayLabel} · {totalHintCount}
              </span>
            </div>

            <div className="p-2">
              {totalHintCount === 0 ? (
                <div
                  className="flex items-center gap-2.5 px-3 py-6 text-[13px]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <CheckCircle2
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--success)" }}
                  />
                  <span>
                    Für morgen und übermorgen steht nichts an – alles ruhig.
                  </span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {upcomingDayHints.items.map(({ termin: t, badge }) => {
                    const isImportant =
                      t.wichtig ||
                      ["klausur", "klassenarbeit", "abgabe"].includes(
                        t.typ.toLowerCase()
                      );
                    return (
                      <div
                        key={`next-${t.id}`}
                        className="flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-[var(--bg-subtle)]"
                        style={{
                          background: "var(--bg-app)",
                          borderColor: isImportant
                            ? "var(--highlight-border)"
                            : "var(--border)",
                          borderLeftWidth: isImportant ? "3px" : "1px",
                          borderLeftColor: isImportant
                            ? "var(--highlight)"
                            : "var(--border-strong)",
                        }}
                      >
                        <div
                          className="mt-0.5 shrink-0"
                          style={{
                            color: isImportant
                              ? "var(--highlight)"
                              : "var(--text-muted)",
                          }}
                        >
                          <CalendarClock className="h-4 w-4" strokeWidth={1.9} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="truncate text-[13px] font-semibold"
                              style={{ color: "var(--text-primary)" }}
                            >
                              {t.typ}
                              {t.fach && t.fach !== "Allgemein"
                                ? ` · ${t.fach}`
                                : ""}
                            </span>
                            <span
                              className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
                              style={{
                                background: isImportant
                                  ? "var(--highlight-soft)"
                                  : "var(--bg-subtle)",
                                color: isImportant
                                  ? "var(--highlight)"
                                  : "var(--text-secondary)",
                              }}
                            >
                              {badge}
                            </span>
                          </div>
                          <p
                            className="mt-0.5 text-[12px]"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            {t.titel}
                            {t.start ? ` · ${t.start} Uhr` : ""}
                          </p>
                        </div>
                      </div>
                    );
                  })}

                  {gradeWarnings.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-[var(--bg-subtle)]"
                      style={{
                        background: "var(--bg-app)",
                        borderColor: "var(--warn-border)",
                        borderLeftWidth: "3px",
                        borderLeftColor: "var(--warn)",
                      }}
                    >
                      <div
                        className="mt-0.5 shrink-0"
                        style={{ color: "var(--warn)" }}
                      >
                        <AlertTriangle className="h-4 w-4" strokeWidth={1.9} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="truncate text-[13px] font-semibold"
                            style={{ color: "var(--text-primary)" }}
                          >
                            {w.title}
                          </span>
                          <span
                            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
                            style={{
                              background: "var(--warn-soft)",
                              color: "var(--warn)",
                            }}
                          >
                            {w.badge}
                          </span>
                        </div>
                        <p
                          className="mt-0.5 text-[12px]"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {w.detail}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        );

      case "subjects":
        return (
          <>
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: "var(--border)" }}
            >
              <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">
                Fächer-Überblick
              </h2>
              {!arrangeMode && (
                <button
                  type="button"
                  onClick={() => onNavigate("noten")}
                  className="inline-flex items-center gap-0.5 text-[12px] font-medium transition-opacity hover:opacity-80"
                  style={{ color: "var(--accent)" }}
                >
                  Alle Noten
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="hairline-list">
              {metrics.summaries.map((s) => {
                const barColor = s.critical ? "var(--warn)" : "var(--accent)";
                const pct = Math.max(0, Math.min(100, (s.average / 15) * 100));
                return (
                  <button
                    key={s.fach}
                    type="button"
                    onClick={() => {
                      if (arrangeMode) return;
                      if (onSelectSubject) {
                        onSelectSubject(s.fach);
                      } else {
                        onNavigate("noten");
                      }
                    }}
                    className="flex w-full items-center gap-4 px-4 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                  >
                    <div className="w-[128px] shrink-0">
                      <div className="truncate text-[13px] font-medium">
                        {s.fach}
                      </div>
                    </div>

                    <div
                      className="h-1.5 flex-1 overflow-hidden rounded-full"
                      style={{ background: "var(--bg-subtle)" }}
                    >
                      <div
                        className={`planer-bar h-full rounded-full transition-[width] duration-300 ${s.critical ? "planer-bar-critical" : ""}`}
                        style={{ width: `${pct}%`, background: barColor }}
                      />
                    </div>

                    <div className="w-[88px] shrink-0 text-right tabular-nums">
                      <span
                        className="text-[12.5px] font-semibold"
                        style={{
                          color: s.critical
                            ? "var(--warn)"
                            : "var(--text-primary)",
                        }}
                      >
                        Ø {s.average.toFixed(1)}
                      </span>
                      <span
                        className="ml-1 text-[11px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        Pkt
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        );

      case "today":
        return (
          <>
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: "var(--border)" }}
            >
              <div>
                <h2 className="text-[13.5px] font-semibold tracking-[-0.01em]">
                  {previewIsShifted ? "Nächster Schultag" : "Heute im Plan"}
                </h2>
                <p
                  className="text-[11.5px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {formatGermanFullDate(previewDay)}
                </p>
              </div>
              {!arrangeMode && (
                <button
                  type="button"
                  onClick={() => onNavigate("planer")}
                  className="inline-flex items-center gap-0.5 text-[12px] font-medium transition-opacity hover:opacity-80"
                  style={{ color: "var(--accent)" }}
                >
                  Plan
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex-1 p-3">
              {previewHoliday ? (
                <div
                  className="flex flex-col items-center justify-center rounded-xl border py-10 text-center text-[13px] font-medium"
                  style={{
                    background: "var(--success-soft)",
                    borderColor: "color-mix(in srgb, var(--success) 30%, transparent)",
                    color: "var(--success)",
                  }}
                >
                  {previewHoliday.name}
                </div>
              ) : timeline.length === 0 ? (
                <div
                  className="flex flex-col items-center justify-center py-10 text-center text-[13px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <Clock className="mb-2 h-5 w-5 opacity-60" />
                  Keine Stunden eingetragen.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {timeline.map((item) => {
                    if (item.kind === "break") {
                      return (
                        <div
                          key={item.key}
                          className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] tabular-nums"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <Coffee className="h-3 w-3 opacity-75" />
                          <span className="font-medium">{item.label}</span>
                          <span>
                            {item.start} – {item.ende} ({item.minutes} Min.)
                          </span>
                        </div>
                      );
                    }

                    const { slot } = item;
                    const cancelled = isLessonCancelled(slot);
                    const display = formatCourseDisplay(slot.fach);
                    return (
                      <div
                        key={item.key}
                        className="flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:bg-[var(--bg-subtle)]"
                        style={{
                          background: cancelled
                            ? "var(--warn-soft)"
                            : "var(--bg-app)",
                          borderColor: cancelled
                            ? "var(--warn-border)"
                            : "var(--border)",
                        }}
                      >
                        <span
                          className="w-5 shrink-0 text-[12px] font-semibold tabular-nums"
                          style={{
                            color: cancelled
                              ? "var(--warn)"
                              : "var(--text-muted)",
                          }}
                        >
                          {slot.stunde}.
                        </span>
                        <span
                          className="w-[82px] shrink-0 text-[11.5px] font-medium tabular-nums"
                          style={{
                            color: cancelled ? "var(--warn)" : "var(--accent)",
                          }}
                        >
                          {slot.start}–{slot.ende}
                        </span>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span
                            className="truncate text-[13px] font-semibold"
                            style={{
                              color: cancelled
                                ? "var(--warn)"
                                : "var(--text-primary)",
                            }}
                          >
                            {display.name && display.name !== "---" ? display.name : "Stunde"}
                          </span>
                          {cancelled && (
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.03em]"
                              style={{
                                background: "var(--warn)",
                                color: "#fff",
                              }}
                            >
                              {getCancellationBadgeLabel(slot)}
                            </span>
                          )}
                          {!cancelled && display.level && (
                            <span
                              className="shrink-0 rounded px-1.5 py-[1px] text-[9.5px] font-semibold tracking-[0.03em]"
                              style={{
                                background:
                                  display.level === "LK"
                                    ? "var(--accent-soft)"
                                    : "var(--bg-subtle)",
                                color:
                                  display.level === "LK"
                                    ? "var(--accent)"
                                    : "var(--text-muted)",
                              }}
                            >
                              {display.level}
                            </span>
                          )}
                        </div>
                        {slot.raum && !cancelled && (
                          <span
                            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                            style={{
                              background: "var(--bg-subtle)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            R {slot.raum}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        );
    }
  };

  const renderWidgetCard = (
    cfg: DashboardWidgetConfig,
    overrideSpanClass?: string
  ) => {
    const isOver = dragOverId === cfg.id && draggingId !== cfg.id;
    const isResizing = resizingState?.id === cfg.id;
    const effectiveSpan = isResizing ? resizingState.span : cfg.span;
    const effectiveMinHeight = isResizing
      ? resizingState.height
      : cfg.minHeight;
    const isWarnBorder =
      cfg.id === "kpi_warn" && gradeWarnings.length > 0 && !arrangeMode;
    const isFocusOpenBorder = cfg.id === "kpi_focus" && focusOpen;

    return (
      <section
        key={cfg.id}
        data-dashboard-widget={cfg.id}
        className={`relative flex flex-col rounded-xl border ${
          !arrangeMode ? "planer-lift-card" : ""
        } ${isResizing ? "" : "transition-all duration-180"} ${
          overrideSpanClass ?? spanToGridClass(effectiveSpan)
        }`}
        style={{
          background: "var(--bg-surface)",
          minHeight: effectiveMinHeight ? `${effectiveMinHeight}px` : undefined,
          borderColor:
            isOver || isResizing
              ? "var(--accent)"
              : isFocusOpenBorder || arrangeMode
                ? "var(--accent-border)"
                : isWarnBorder
                  ? "var(--warn-border)"
                  : "var(--border)",
          boxShadow:
            isOver || isResizing
              ? "0 0 0 2px var(--accent-soft)"
              : "var(--shadow-card)",
          opacity: draggingId === cfg.id ? 0.58 : 1,
        }}
      >
        {renderArrangeBar(cfg)}
        {renderWidgetInner(cfg.id)}

        {/* Echtes Maus-Resize-Handle unten rechts (nur auf Desktop/Tablet mit touch-none!) */}
        {arrangeMode && (
          <div
            role="separator"
            aria-label={`${WIDGET_LABELS[cfg.id]} Größe ziehen`}
            title="Ziehen, um Breite & Höhe anzupassen"
            onPointerDown={(e) =>
              startResize(e, cfg, e.currentTarget.parentElement)
            }
            className="absolute bottom-1 right-1 hidden h-6 w-6 cursor-se-resize touch-none select-none items-end justify-end rounded p-1 transition-opacity hover:opacity-100 md:flex"
            style={{ opacity: 0.78 }}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M9 3L3 9M9 7L7 9"
                stroke="var(--accent)"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}
      </section>
    );
  };

  const widgetMap = useMemo(() => {
    const m = new Map<DashboardModuleId, DashboardWidgetConfig>();
    for (const w of widgets) m.set(w.id, w);
    return m;
  }, [widgets]);

  return (
    <div className="animate-page-enter mx-auto w-full max-w-[1440px] px-5 pt-6 pb-24 md:px-8 xl:px-12 md:pt-8 md:pb-12">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="hidden text-[12px] font-medium tracking-[0.01em] md:inline"
              style={{ color: "var(--text-muted)" }}
            >
              {formatGermanFullDate(today)}
            </span>
            {isPreviewData && (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium"
                style={{
                  background: "var(--accent-soft)",
                  borderColor: "var(--accent-border)",
                  color: "var(--accent)",
                }}
              >
                <Sparkles className="h-2.5 w-2.5" />
                Vorschau-Daten
              </span>
            )}
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.03em] leading-tight sm:mt-1 sm:text-[26px]">
            Übersicht
          </h1>
          <p
            className="mt-1 text-[12.5px] leading-relaxed sm:text-[13.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {arrangeMode ? (
              <>
                <span className="hidden md:inline">
                  Module per Maus verschieben oder an der Ecke rechts unten groß/klein ziehen.
                </span>
                <span className="md:hidden">
                  Module mit den Pfeilen sortieren oder ein-/ausblenden.
                </span>
              </>
            ) : (
              "Dein Schnitt, dein persönlicher Fokus und das Wichtigste für morgen."
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* "Standard" NUR sichtbar im Anordnen-Modus! */}
          {arrangeMode && !isDefaultLayout && (
            <button
              type="button"
              onClick={() => {
                commitWidgets(DEFAULT_WIDGETS);
                showToast("Standard-Layout wiederhergestellt.");
              }}
              className="animate-fade-in inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Standard
            </button>
          )}
          <button
            type="button"
            onClick={() => setArrangeMode((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              background: arrangeMode
                ? "var(--accent-soft)"
                : "var(--bg-surface)",
              borderColor: arrangeMode
                ? "var(--accent-border)"
                : "var(--border)",
              color: arrangeMode ? "var(--accent)" : "var(--text-secondary)",
            }}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            {arrangeMode ? "Fertig" : "Anordnen"}
          </button>
          <button
            type="button"
            onClick={() => onNavigate("settings")}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              color: "var(--text-secondary)",
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Design
          </button>
        </div>
      </header>

      {/* Ausgeblendete Widgets nur im Anordnen-Modus zurückholen */}
      {arrangeMode && hiddenWidgets.length > 0 && (
        <div
          className="animate-slide-up-soft mt-4 flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2.5"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border)",
          }}
        >
          <span
            className="text-[11.5px] font-medium"
            style={{ color: "var(--text-muted)" }}
          >
            Ausgeblendet:
          </span>
          {hiddenWidgets.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setWidgetVisible(w.id, true)}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-primary)",
              }}
            >
              <Plus className="h-3 w-3" style={{ color: "var(--accent)" }} />
              {WIDGET_LABELS[w.id]}
            </button>
          ))}
        </div>
      )}

      {/* Standard-Layout rendert exakt wie gewohnt; im Anordnen- oder Custom-Modus als freies 12-Spalten-Grid */}
      {isDefaultLayout && !arrangeMode ? (
        <div className="mt-6 space-y-4">
          <div ref={gridRef} className="grid grid-cols-12 gap-3">
            {renderWidgetCard(widgetMap.get("kpi_avg")!)}
            {renderWidgetCard(widgetMap.get("kpi_focus")!)}
            {renderWidgetCard(widgetMap.get("kpi_warn")!)}
          </div>
          <div className="grid grid-cols-12 gap-4">
            <div className="col-span-12 space-y-4 lg:col-span-7">
              {renderWidgetCard(widgetMap.get("warnings")!, "col-span-12")}
              {renderWidgetCard(widgetMap.get("subjects")!, "col-span-12")}
            </div>
            {renderWidgetCard(widgetMap.get("today")!)}
          </div>
        </div>
      ) : (
        <div ref={gridRef} className="mt-6 grid grid-cols-12 gap-3.5">
          {visibleWidgets.length === 0 ? (
            <div
              className="col-span-12 rounded-xl border border-dashed py-14 text-center text-[13px]"
              style={{
                borderColor: "var(--border-strong)",
                color: "var(--text-muted)",
              }}
            >
              Alle Module sind ausgeblendet. Drücke auf „Anordnen“, um sie
              einzeln zurückzuholen oder auf „Standard“ zu setzen.
            </div>
          ) : (
            visibleWidgets.map((cfg) => renderWidgetCard(cfg))
          )}
        </div>
      )}
      {/* Entwurf A: Ruhige Nur-Lesen-Detail-Karte — per Portal IMMER exakt viewport-zentriert! */}
      {infoTermin &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="animate-fade-in fixed inset-0 z-[120] flex items-center justify-center p-4"
            style={{ background: "rgba(0, 0, 0, 0.48)", backdropFilter: "blur(3px)" }}
            onClick={() => setInfoTerminId(null)}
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
                      if (d === null) return null;
                      return (
                        <span
                          className="font-medium tabular-nums"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {formatCountdown(d)}
                        </span>
                      );
                    })()}
                  </div>
                  <h2 className="mt-2 break-words text-[20px] font-semibold tracking-[-0.02em] leading-tight">
                    {infoTermin.fach && infoTermin.fach !== "Allgemein"
                      ? infoTermin.fach
                      : infoTermin.titel}
                  </h2>
                  {infoTermin.fach &&
                    infoTermin.fach !== "Allgemein" &&
                    infoTermin.titel &&
                    infoTermin.titel !== infoTermin.fach && (
                      <p
                        className="mt-0.5 break-words text-[13.5px]"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {infoTermin.titel}
                      </p>
                    )}
                </div>

                <button
                  type="button"
                  onClick={() => setInfoTerminId(null)}
                  aria-label="Schließen"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                  style={{
                    background: "var(--bg-subtle)",
                    borderColor: "var(--border)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div
                  className="rounded-xl border px-3 py-2.5"
                  style={{
                    background: "var(--bg-app)",
                    borderColor: "var(--border)",
                  }}
                >
                  <div
                    className="flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.04em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <Clock className="h-3 w-3" />
                    Wann
                  </div>
                  <div className="mt-1 text-[13px] font-medium tabular-nums">
                    {formatShortDate(infoTermin.datum)}
                    {infoTermin.endDatum && infoTermin.endDatum > infoTermin.datum
                      ? ` – ${formatShortDate(infoTermin.endDatum)}`
                      : infoTermin.start
                        ? ` · ${infoTermin.start}${infoTermin.ende ? `–${infoTermin.ende}` : ""} Uhr`
                        : " · Ganztägig"}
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
                    className="flex items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.04em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <MapPin className="h-3 w-3" />
                    Stunde &amp; Raum
                  </div>
                  <div className="mt-1 text-[13px] font-medium">
                    {[
                      infoTermin.stunde && infoTermin.stunde !== "Zeit"
                        ? `${infoTermin.stunde}. Std.`
                        : "",
                      infoTermin.raum ? `Raum ${infoTermin.raum}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </div>
                </div>
              </div>

              <div
                className="rounded-xl border p-3.5"
                style={{
                  background: "var(--bg-app)",
                  borderColor: "var(--border)",
                }}
              >
                <div
                  className="text-[10.5px] font-semibold tracking-[0.04em] uppercase"
                  style={{ color: "var(--text-muted)" }}
                >
                  Notizen
                </div>
                <p
                  className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed"
                  style={{
                    color: infoTermin.notiz
                      ? "var(--text-primary)"
                      : "var(--text-muted)",
                  }}
                >
                  {infoTermin.notiz || "Keine zusätzlichen Notizen hinterlegt."}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const id = infoTermin.id;
                    setInfoTerminId(null);
                    if (onShowTerminInCalendar) {
                      onShowTerminInCalendar(id);
                    } else {
                      onNavigate("planer");
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[12px] font-medium transition-opacity hover:opacity-80"
                  style={{ color: "var(--accent)" }}
                >
                  Im Kalender
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setInfoTerminId(null)}
                    className="rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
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
                      const id = infoTermin.id;
                      setInfoTerminId(null);
                      if (onSelectTermin) {
                        onSelectTermin(id);
                      } else {
                        onNavigate("planer");
                      }
                    }}
                    className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90"
                    style={{ background: "var(--accent)" }}
                  >
                    Bearbeiten
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>,
          document.body
        )}

      {/* Schwebende Vorschau beim Ziehen eines Dashboard-Moduls */}
      {ghostDrag && (
        <div
          className="pointer-events-none fixed z-[90] flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-semibold"
          style={{
            left: ghostDrag.x,
            top: ghostDrag.y,
            transform: "translate(-50%, -50%)",
            background: "var(--bg-surface)",
            borderColor: "var(--accent)",
            color: "var(--accent)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <GripVertical className="h-3.5 w-3.5 shrink-0" />
          <span>{WIDGET_LABELS[ghostDrag.id]}</span>
        </div>
      )}
    </div>
  );
}
