import {
  Bell,
  Calendar,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Filter,
  GripVertical,
  List,
  Plus,
  RefreshCw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CleanDatePicker } from "../components/CleanDatePicker";
import { CleanSelect } from "../components/CleanSelect";
import { CleanTimePicker } from "../components/CleanTimePicker";
import { SegmentedControl } from "../components/SegmentedControl";
import { registerBackHandler } from "../lib/backStack";
import {
  MONTHS_DE,
  WEEKDAYS_SHORT_DE,
  buildDaySlotOptions,
  buildDayTimeline,
  buildMonthGrid,
  formatCourseDisplay,
  formatGermanFullDate,
  fromIsoDate,
  getCancellationBadgeLabel,
  isLessonCancelled,
  mergeLiveWithStandardCancellations,
  toIsoDate,
  toPlanWeekdayKey,
} from "../lib/schedule";
import { findHolidayForDate } from "../lib/holidays";
import { syncVpMobilReferenceWeek } from "../lib/liveSync";
import { pullGoogleCalendarNow, syncGoogleCalendarNow } from "../lib/googleCalendar";
import { formatShortDate } from "../lib/scoring";
import { analyzeGermanText } from "../lib/spellcheck";
import { usePlaner } from "../store/usePlanerStore";
import type { Termin } from "../types/planer";

type PlanerTab = "calendar" | "timetable" | "list";

const TERMIN_TYPES = [
  "Klausur",
  "Test",
  "Abgabe",
  "Referat",
  "Hausaufgabe",
  "Veranstaltung",
  "Erinnerung",
  "Bemerkung",
];

const REMINDER_OPTIONS = [
  { value: "none", label: "Keine Erinnerung" },
  { value: "at_lesson", label: "Zur Stunde / Pause" },
  { value: "1d", label: "1 Tag vorher" },
  { value: "3d", label: "3 Tage vorher" },
  { value: "7d", label: "7 Tage vorher" },
];

const IMPORTANT_TYPES = new Set(["klausur", "klassenarbeit", "abgabe", "test"]);

const TAB_OPTIONS = [
  { value: "calendar" as PlanerTab, label: "Kalender", icon: CalendarDays },
  { value: "timetable" as PlanerTab, label: "Stundenplan", icon: Clock },
  { value: "list" as PlanerTab, label: "Liste", icon: List },
];

function getIsoWeekNumber(date: Date): number {
  const tmp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  return Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function getWeekDaysMondayFirst(anchor: Date): Date[] {
  const day = anchor.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + diffToMonday);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

interface PlanerPageProps {
  initialTerminId?: number | null;
  onClearInitialTermin?: () => void;
}

export function PlanerPage({
  initialTerminId,
  onClearInitialTermin,
}: PlanerPageProps = {}) {
  const {
    data,
    updateSetting,
    updateSettings,
    addTermin,
    updateTermin,
    deleteTermin,
    applyGooglePullResult,
    attachGoogleEventIds,
    showToast,
  } = usePlaner();
  const {
    vp_standard_plan,
    vp_live_days,
    vp_hidden_courses,
    vp_known_courses,
    vp_schulnummer,
    vp_user,
    vp_pass,
    vp_klasse,
    custom_subjects,
    cached_holidays,
  } = data.einstellungen;
  const [vpSyncing, setVpSyncing] = useState(false);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [calendarMode, setCalendarMode] = useState<"month" | "day">("month");
  const [calDayDate, setCalDayDate] = useState<Date>(() => new Date());
  const [dayOverlayIso, setDayOverlayIso] = useState<string | null>(null);
  const [calDragStart, setCalDragStart] = useState<string | null>(null);
  const [calDragCurr, setCalDragCurr] = useState<string | null>(null);
  const [draggingTerminId, setDraggingTerminId] = useState<number | null>(null);
  const [dropTargetIso, setDropTargetIso] = useState<string | null>(null);
  const [dropTargetSlotKey, setDropTargetSlotKey] = useState<string | null>(null);
  const [ghostDrag, setGhostDrag] = useState<{
    termin: Termin;
    x: number;
    y: number;
  } | null>(null);
  const pointerDragRef = useRef<{
    termin: Termin;
    startX: number;
    startY: number;
    active: boolean;
    mode: "month" | "day";
  } | null>(null);
  const daySlotTargetsRef = useRef<
    Map<string, { stunde: string; start: string; ende: string; raum?: string; fach?: string }>
  >(new Map());
  const mobileSwipeXRef = useRef<number | null>(null);

  const today = useMemo(() => new Date(), []);
  const todayIso = toIsoDate(today);

  const [activeTab, setActiveTab] = useState<PlanerTab>("calendar");
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [planDate, setPlanDate] = useState<Date>(today);
  const [showFilter, setShowFilter] = useState(false);

  // Slide-in Overlay State (komplett im gleichen Fenster)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formDatum, setFormDatum] = useState(todayIso);
  const [formEndDatum, setFormEndDatum] = useState("");
  const [formTitel, setFormTitel] = useState("");
  const [formTyp, setFormTyp] = useState("Klausur");
  const [formSlotId, setFormSlotId] = useState("allday");
  const [formCustomStart, setFormCustomStart] = useState("09:00");
  const [formCustomEnd, setFormCustomEnd] = useState("10:00");
  const [formFach, setFormFach] = useState("Allgemein");
  const [formReminder, setFormReminder] = useState("1d");
  const [formWichtig, setFormWichtig] = useState(true);
  const [formGoogle, setFormGoogle] = useState(true);
  const [formNotiz, setFormNotiz] = useState("");

  // Fach-Auswahl im Termin-Drawer: berücksichtigt den Kurs-Filter (case-sensitive: MA1 != ma1!),
  // zeigt lesbare Fachnamen ("ge1" -> "Geschichte") und vermeidet Dubletten ("Mathe" / "Mathematik").
  const allSubjects = useMemo(() => {
    const hidden = new Set(vp_hidden_courses.map((c) => c.trim()));
    const result: string[] = [];
    const seenLower = new Set<string>();

    const addUnique = (raw: string) => {
      const clean = raw.trim();
      if (!clean || clean === "---") return;
      const nice =
        clean === "Allgemein" || clean === "Pause" || clean === "Freistunde"
          ? clean
          : formatCourseDisplay(clean).name;
      if (!nice || nice === "---") return;
      const lower = nice.toLowerCase();
      if (seenLower.has(lower)) return;
      // "Mathematik" und "Mathe" nicht doppelt aufführen
      if (
        (lower === "mathematik" && seenLower.has("mathe")) ||
        (lower === "mathe" && seenLower.has("mathematik"))
      ) {
        return;
      }
      seenLower.add(lower);
      result.push(nice);
    };

    // 1. Sichtbare (nicht ausgeblendete) Kurse aus dem Stundenplan / VpMobil
    for (const c of vp_known_courses) {
      const clean = c.trim();
      if (!clean || clean === "---" || hidden.has(clean)) continue;
      addUnique(clean);
    }
    for (const slots of Object.values(vp_standard_plan ?? {})) {
      for (const sl of slots) {
        const clean = (sl.fach ?? "").trim();
        if (!clean || clean === "---" || hidden.has(clean)) continue;
        addUnique(clean);
      }
    }

    // 2. Eigene manuelle Fächer (aus Noten & Cevex)
    for (const c of custom_subjects ?? []) {
      addUnique(c);
    }

    // 3. Fächer aus Cevex-Noten (nur wenn nicht per Kurs-Filter ausgeblendet)
    for (const n of data.noten) {
      const clean = n.fach.trim();
      if (!clean || hidden.has(clean)) continue;
      addUnique(clean);
    }

    // 4. Beim Bearbeiten eines bestehenden Termins dessen Fach immer beibehalten
    if (editingId !== null && formFach && formFach.trim()) {
      addUnique(formFach);
    }

    // 5. Allgemeine Einträge ans Ende bzw. alphabetisch sauber sortieren
    const sorted = result
      .filter((x) => x !== "Allgemein" && x !== "Pause" && x !== "Freistunde")
      .sort((a, b) => a.localeCompare(b, "de"));
    return ["Allgemein", ...sorted, "Pause", "Freistunde"];
  }, [
    vp_known_courses,
    vp_hidden_courses,
    vp_standard_plan,
    custom_subjects,
    data.noten,
    editingId,
    formFach,
  ]);

  const monthCells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const termineByDate = useMemo(() => {
    const map = new Map<string, Termin[]>();
    const push = (iso: string, t: Termin) => {
      const list = map.get(iso) ?? [];
      list.push(t);
      map.set(iso, list);
    };

    for (const t of data.termine) {
      if (t.endDatum && t.endDatum > t.datum) {
        const startD = fromIsoDate(t.datum);
        const endD = fromIsoDate(t.endDatum);
        const curr = new Date(startD);
        let guard = 0;
        while (curr <= endD && guard < 120) {
          push(toIsoDate(curr), t);
          curr.setDate(curr.getDate() + 1);
          guard += 1;
        }
      } else {
        push(t.datum, t);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.start || "00:00").localeCompare(b.start || "00:00"));
    }
    return map;
  }, [data.termine]);

  const drawerSlots = useMemo(() => {
    const d = fromIsoDate(formDatum);
    const slots = vp_standard_plan[toPlanWeekdayKey(d)] ?? [];
    const base = buildDaySlotOptions(slots, vp_hidden_courses);
    return [
      ...base,
      {
        id: "custom_time",
        label: "Eigene Uhrzeit",
        sublabel: "z. B. 09:00–10:00 Lernen",
        stunde: "Zeit",
        start: formCustomStart,
        ende: formCustomEnd,
        fach: "Allgemein",
        raum: "",
        kind: "allday" as const,
      },
    ];
  }, [formDatum, vp_standard_plan, vp_hidden_courses, formCustomStart, formCustomEnd]);

  const overlayData = useMemo(() => {
    if (!dayOverlayIso) return null;
    const dateObj = fromIsoDate(dayOverlayIso);
    const holiday = findHolidayForDate(dayOverlayIso, cached_holidays);
    const dayTermine = termineByDate.get(dayOverlayIso) ?? [];
    const multiOrAllDay = dayTermine.filter(
      (t) => !t.start || (t.endDatum && t.endDatum > t.datum)
    );
    const timedFree = dayTermine
      .filter((t) => Boolean(t.start) && !(t.endDatum && t.endDatum > t.datum))
      .sort((a, b) => (a.start || "").localeCompare(b.start || ""));
    const stdSlots = vp_standard_plan[toPlanWeekdayKey(dateObj)] ?? [];
    const live = vp_live_days?.[dayOverlayIso];
    const merged = holiday
      ? []
      : live && live.length > 0
        ? mergeLiveWithStandardCancellations(live, stdSlots, vp_hidden_courses)
        : stdSlots;
    const timelineItems = holiday
      ? []
      : buildDayTimeline(merged, timedFree, vp_hidden_courses);

    const attachedIds = new Set<number>();
    for (const item of timelineItems) {
      for (const n of item.notes) attachedIds.add(n.id);
    }
    const freeBlocks = timedFree.filter((t) => !attachedIds.has(t.id));

    return { dateObj, holiday, multiOrAllDay, timelineItems, freeBlocks };
  }, [
    dayOverlayIso,
    cached_holidays,
    termineByDate,
    vp_standard_plan,
    vp_live_days,
    vp_hidden_courses,
  ]);

  const planDateIso = toIsoDate(planDate);
  const planHoliday = findHolidayForDate(planDateIso, cached_holidays);
  const liveDaySlots = vp_live_days?.[planDateIso];
  const isLiveDay = Boolean(liveDaySlots && liveDaySlots.length > 0);
  // Stundenplan: bewusst OHNE Erinnerungen/Termin-Bemerkungen, aber MIT Ausfällen & Freistunden
  const planTimeline = useMemo(() => {
    if (planHoliday) return [];
    const stdSlots = vp_standard_plan[toPlanWeekdayKey(planDate)] ?? [];
    const mergedSlots = isLiveDay
      ? mergeLiveWithStandardCancellations(liveDaySlots!, stdSlots, vp_hidden_courses)
      : stdSlots;
    return buildDayTimeline(mergedSlots, [], vp_hidden_courses);
  }, [planHoliday, isLiveDay, liveDaySlots, vp_standard_plan, planDate, vp_hidden_courses]);

  // Google-Kalender Tages-Timeline: kompletter Tag durchgetaktet MIT Stunden, Pausen, Freistunden & Terminen/Erinnerungen
  const calDayIso = toIsoDate(calDayDate);
  const calDayHoliday = findHolidayForDate(calDayIso, cached_holidays);
  const calDayTimeline = useMemo(() => {
    const dayTermine = termineByDate.get(calDayIso) ?? [];
    if (calDayHoliday) return { items: [], allDay: dayTermine };
    const stdSlots = vp_standard_plan[toPlanWeekdayKey(calDayDate)] ?? [];
    const live = vp_live_days?.[calDayIso];
    const merged =
      live && live.length > 0
        ? mergeLiveWithStandardCancellations(live, stdSlots, vp_hidden_courses)
        : stdSlots;
    const items = buildDayTimeline(merged, dayTermine, vp_hidden_courses);
    const allDay = dayTermine.filter((t) => !t.start);
    return { items, allDay };
  }, [calDayDate, calDayIso, calDayHoliday, termineByDate, vp_standard_plan, vp_live_days, vp_hidden_courses]);

  const handleSyncVpNow = async () => {
    if (!vp_schulnummer || !vp_klasse) {
      showToast("Bitte zuerst Schulnummer, Klasse & Login unter Einstellungen eintragen.", "warn");
      return;
    }
    setVpSyncing(true);
    const res = await syncVpMobilReferenceWeek(
      vp_schulnummer,
      vp_user,
      vp_pass ?? "",
      vp_klasse,
      vp_hidden_courses
    );
    setVpSyncing(false);
    if (res.ok) {
      const patch: Partial<typeof data.einstellungen> = {
        last_vp_sync_date: toIsoDate(new Date()),
      };
      if (res.knownCourses?.length) patch.vp_known_courses = res.knownCourses;
      if (res.standardPlan && Object.keys(res.standardPlan).length) {
        patch.vp_standard_plan = res.standardPlan;
      }
      if (res.liveDays && Object.keys(res.liveDays).length) {
        patch.vp_live_days = { ...(vp_live_days ?? {}), ...res.liveDays };
      }
      updateSettings(patch);
      showToast(res.message, "success");
    } else {
      showToast(res.message, "warn");
    }
  };

  const drawerDayTermine = termineByDate.get(formDatum) ?? [];

  const openNewDrawer = (isoDate: string, preselectSlotStart?: string, preselectFach?: string) => {
    const d = fromIsoDate(isoDate);
    const slots = vp_standard_plan[toPlanWeekdayKey(d)] ?? [];
    const opts = buildDaySlotOptions(slots, vp_hidden_courses);
    const matchedSlot = preselectSlotStart
      ? opts.find((o) => o.start === preselectSlotStart && o.kind !== "range")
      : undefined;

    setEditingId(null);
    setFormDatum(isoDate);
    setFormEndDatum("");
    setFormTitel("");
    setFormTyp("Klausur");
    setFormSlotId(matchedSlot?.id ?? "allday");
    setFormCustomStart("09:00");
    setFormCustomEnd("10:00");
    setFormFach(preselectFach ?? matchedSlot?.fach ?? "Allgemein");
    setFormReminder("1d");
    setFormWichtig(true);
    setFormGoogle(true);
    setFormNotiz("");
    setDrawerOpen(true);
  };

  const openEditDrawer = (t: Termin) => {
    const d = fromIsoDate(t.datum);
    const slots = vp_standard_plan[toPlanWeekdayKey(d)] ?? [];
    const opts = buildDaySlotOptions(slots, vp_hidden_courses);
    const matched = opts.find(
      (o) =>
        (t.stunde && o.stunde === t.stunde) ||
        (t.start && t.ende && o.start === t.start && o.ende === t.ende) ||
        (t.start && o.start === t.start)
    );
    const isCustomTime = !matched && Boolean(t.start) && !(t.endDatum && t.endDatum > t.datum);

    setEditingId(t.id);
    setFormDatum(t.datum);
    setFormEndDatum(t.endDatum ?? "");
    setFormTitel(t.titel);
    setFormTyp(t.typ);
    setFormSlotId(isCustomTime ? "custom_time" : (matched?.id ?? "allday"));
    setFormCustomStart(t.start || "09:00");
    setFormCustomEnd(t.ende || "10:00");
    const rawEditFach = (t.fach || "Allgemein").trim();
    const displayEditFach =
      rawEditFach === "Allgemein" || rawEditFach === "Pause" || rawEditFach === "Freistunde"
        ? rawEditFach
        : formatCourseDisplay(rawEditFach).name || rawEditFach;
    setFormFach(displayEditFach);
    setFormReminder(t.erinnerung ?? "none");
    setFormWichtig(t.wichtig);
    setFormGoogle(t.google_id === "Google Sync");
    setFormNotiz(t.notiz ?? "");
    setDrawerOpen(true);
  };

  useEffect(() => {
    if (!initialTerminId) return;
    const target = data.termine.find((t) => t.id === initialTerminId);
    if (target) {
      const d = fromIsoDate(target.datum);
      setActiveTab("calendar");
      setViewYear(d.getFullYear());
      setViewMonth(d.getMonth());
      setCalDayDate(d);
      openEditDrawer(target);
    }
    onClearInitialTermin?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTerminId]);

  const handleSaveTermin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitel.trim();
    if (!cleanTitle) {
      showToast("Bitte gib einen Titel oder eine Bemerkung ein.", "warn");
      return;
    }

    const isMultiDay = Boolean(formEndDatum && formEndDatum > formDatum);
    const isCustomTime = !isMultiDay && formSlotId === "custom_time";
    const slot = isMultiDay || isCustomTime ? undefined : drawerSlots.find((o) => o.id === formSlotId);
    const payload = {
      titel: cleanTitle,
      datum: formDatum,
      endDatum: isMultiDay ? formEndDatum : undefined,
      stunde: isCustomTime ? "Zeit" : (slot?.stunde ?? ""),
      start: isCustomTime ? formCustomStart : (slot?.start ?? ""),
      ende: isCustomTime ? formCustomEnd : (slot?.ende ?? ""),
      raum: slot?.raum ?? "",
      typ: formTyp,
      fach: formFach || slot?.fach || "Allgemein",
      wichtig: formWichtig || IMPORTANT_TYPES.has(formTyp.toLowerCase()),
      erinnerung: formReminder,
      notiz: formNotiz.trim() || undefined,
      google_id: formGoogle ? "Google Sync" : "Lokal",
    };

    if (editingId !== null) {
      updateTermin({ id: editingId, ...payload });
      showToast("Eintrag aktualisiert.", "success");
    } else {
      addTermin(payload);
      showToast(
        formGoogle
          ? `${formTyp} gespeichert & für Google Sync vorgemerkt.`
          : `${formTyp} lokal gespeichert.`,
        "success"
      );
    }
    setDrawerOpen(false);
  };

  const toggleCourseHidden = (course: string) => {
    // Exakt nach Groß-/Kleinschreibung trennen ("MA1" Leistungskurs != "ma1" Grundkurs)
    const key = course.trim();
    const exists = vp_hidden_courses.some((c) => c.trim() === key);
    const next = exists
      ? vp_hidden_courses.filter((c) => c.trim() !== key)
      : [...vp_hidden_courses, key];
    updateSetting("vp_hidden_courses", next);
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const shiftPlanDay = (delta: number) => {
    const d = new Date(planDate);
    d.setDate(d.getDate() + delta);
    setPlanDate(d);
  };

  const sortedListTermine = useMemo(() => {
    return [...data.termine].sort((a, b) =>
      `${a.datum} ${a.start}`.localeCompare(`${b.datum} ${b.start}`)
    );
  }, [data.termine]);

  const googleSyncCount = useMemo(
    () => data.termine.filter((t) => t.google_id === "Google Sync").length,
    [data.termine]
  );

  const moveTerminToDate = (terminId: number, targetIso: string) => {
    const t = data.termine.find((item) => item.id === terminId);
    if (!t || t.datum === targetIso) return;
    const oldStart = fromIsoDate(t.datum);
    const newStart = fromIsoDate(targetIso);
    const deltaDays = Math.round(
      (newStart.getTime() - oldStart.getTime()) / (24 * 60 * 60 * 1000)
    );
    let nextEndDatum = t.endDatum;
    if (t.endDatum && t.endDatum > t.datum) {
      const oldEnd = fromIsoDate(t.endDatum);
      oldEnd.setDate(oldEnd.getDate() + deltaDays);
      nextEndDatum = toIsoDate(oldEnd);
    }
    updateTermin({
      ...t,
      datum: targetIso,
      endDatum: nextEndDatum,
    });
    showToast(
      `„${t.titel}“ auf ${formatShortDate(targetIso)} verschoben.`,
      "success"
    );
  };

  const moveTerminToSlot = (
    terminId: number,
    target: { stunde: string; start: string; ende: string; raum?: string; fach?: string }
  ) => {
    const t = data.termine.find((item) => item.id === terminId);
    if (!t) return;
    updateTermin({
      ...t,
      stunde: target.stunde,
      start: target.start,
      ende: target.ende,
      raum: target.raum ?? t.raum,
      fach:
        t.fach && t.fach !== "Allgemein"
          ? t.fach
          : (target.fach ?? t.fach),
    });
    showToast(
      `„${t.titel}“ auf ${target.start}–${target.ende} verschoben.`,
      "success"
    );
  };

  const handleGoogleSyncClick = async () => {
    setGoogleSyncing(true);
    // 1. Erst Änderungen aus Google Kalender holen (2-Wege-Sync!)
    let nextTermine = data.termine;
    const pullRes = await pullGoogleCalendarNow(data.termine);
    if (pullRes.ok) {
      const pulledChanges =
        pullRes.updatedTermine.length +
        pullRes.addedTermine.length +
        pullRes.deletedIds.length;
      if (pulledChanges > 0 || Object.keys(pullRes.confirmedEventIds).length > 0) {
        // Frisch gezogene Termine sofort lokal zusammenführen, damit der Push
        // danach KEINE frischen Google-Änderungen mit altem State überschreibt!
        const deletedSet = new Set(pullRes.deletedIds);
        const updatedMap = new Map(pullRes.updatedTermine.map((t) => [t.id, t]));
        nextTermine = data.termine
          .filter((t) => !deletedSet.has(t.id))
          .map((t) => {
            const upd = updatedMap.get(t.id);
            if (upd) return upd;
            const confirmed = pullRes.confirmedEventIds[String(t.id)];
            return confirmed ? { ...t, google_event_id: confirmed } : t;
          });
        const existingIds = new Set(nextTermine.map((t) => t.id));
        const existingEvIds = new Set(
          nextTermine.map((t) => t.google_event_id).filter(Boolean)
        );
        for (const a of pullRes.addedTermine) {
          if (
            !existingIds.has(a.id) &&
            !(a.google_event_id && existingEvIds.has(a.google_event_id))
          ) {
            nextTermine.push(a);
          }
        }
        applyGooglePullResult({
          updated: pullRes.updatedTermine,
          added: pullRes.addedTermine,
          deletedIds: pullRes.deletedIds,
          eventIds: pullRes.confirmedEventIds,
          pulledLiveDays: pullRes.pulledLiveDays,
        });
      }
    }
    // 2. Danach diff-basierten Push mit dem aktuellen Stand ausführen
    const res = await syncGoogleCalendarNow({ ...data, termine: nextTermine });
    if (res.ok && res.eventIdMap && Object.keys(res.eventIdMap).length > 0) {
      attachGoogleEventIds(res.eventIdMap);
    }
    setGoogleSyncing(false);
    showToast(res.message, res.ok ? "success" : "warn");
  };

  // Universelles Pointer-Event Drag-and-Drop (funktioniert 100% zuverlässig in
  // Windows Tauri 2 WebView2, Browsern & Touchscreens – kein HTML5-Drag-Blocker!)
  const startTerminPointerDrag = (
    e: React.PointerEvent,
    termin: Termin,
    mode: "month" | "day"
  ) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if ((e.target as HTMLElement).closest("[data-pill-action]")) return;
    e.stopPropagation();
    pointerDragRef.current = {
      termin,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      mode,
    };
  };

  // Android Zurück-Taste: erst Drawer → Tages-Overlay → Tab zurück zu Kalender
  useEffect(() => {
    return registerBackHandler(() => {
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      if (dayOverlayIso) {
        setDayOverlayIso(null);
        return true;
      }
      if (activeTab !== "calendar") {
        setActiveTab("calendar");
        return true;
      }
      if (calendarMode === "day") {
        setCalendarMode("month");
        return true;
      }
      return false;
    });
  }, [drawerOpen, dayOverlayIso, activeTab, calendarMode]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag) return;
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (!drag.active && dist >= 5) {
        drag.active = true;
        setCalDragStart(null);
        setCalDragCurr(null);
        setDraggingTerminId(drag.termin.id);
      }
      if (!drag.active) return;

      setGhostDrag({ termin: drag.termin, x: e.clientX, y: e.clientY });
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      if (drag.mode === "month") {
        const isoEl = el?.closest("[data-drop-iso]") as HTMLElement | null;
        setDropTargetIso(isoEl?.dataset.dropIso ?? null);
      } else {
        const slotEl = el?.closest("[data-drop-slot-key]") as HTMLElement | null;
        setDropTargetSlotKey(slotEl?.dataset.dropSlotKey ?? null);
      }
    };

    const onUp = (e: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag) return;
      pointerDragRef.current = null;

      if (!drag.active) {
        openEditDrawer(drag.termin);
        return;
      }

      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      if (drag.mode === "month") {
        const isoEl = el?.closest("[data-drop-iso]") as HTMLElement | null;
        const iso = isoEl?.dataset.dropIso;
        if (iso) {
          moveTerminToDate(drag.termin.id, iso);
        }
      } else {
        const slotEl = el?.closest("[data-drop-slot-key]") as HTMLElement | null;
        const key = slotEl?.dataset.dropSlotKey;
        const target = key ? daySlotTargetsRef.current.get(key) : undefined;
        if (target) {
          moveTerminToSlot(drag.termin.id, target);
        }
      }

      setDraggingTerminId(null);
      setDropTargetIso(null);
      setDropTargetSlotKey(null);
      setGhostDrag(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  });

  const calDragRange =
    calDragStart && calDragCurr
      ? calDragStart <= calDragCurr
        ? [calDragStart, calDragCurr]
        : [calDragCurr, calDragStart]
      : null;

  const finishCalendarDrag = () => {
    if (!calDragStart || !calDragCurr) return;
    const [a, b] =
      calDragStart <= calDragCurr
        ? [calDragStart, calDragCurr]
        : [calDragCurr, calDragStart];
    setCalDragStart(null);
    setCalDragCurr(null);

    if (a === b) {
      setDayOverlayIso(a);
    } else {
      openNewDrawer(a);
      setFormEndDatum(b);
      setFormTyp("Veranstaltung");
      setFormSlotId("allday");
    }
  };

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="animate-page-enter mx-auto w-full max-w-[1440px] px-5 pt-6 pb-24 md:px-8 xl:px-12 md:pt-8 md:pb-12">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] md:text-[26px]">
              Termine &amp; Plan
            </h1>
            <p
              className="mt-0.5 text-[13.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              Kalender, Klausuren, Bemerkungen und dein gefilterter Stundenplan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={googleSyncing}
              onClick={() => void handleGoogleSyncClick()}
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${googleSyncing ? "animate-spin" : ""}`} />
              <span>{googleSyncing ? "Sync läuft…" : "Google Sync"}</span>
              <span
                className="rounded px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums"
                style={{
                  background: "var(--accent-soft)",
                  color: "var(--accent)",
                }}
              >
                {googleSyncCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openNewDrawer(activeTab === "timetable" ? planDateIso : todayIso)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
              style={{ background: "var(--accent)" }}
            >
              <Plus className="h-3.5 w-3.5" />
              Eintrag
            </button>
          </div>
        </header>

        {/* Sub-Toolbar mit Sliding Switch */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            options={TAB_OPTIONS}
            value={activeTab}
            onChange={setActiveTab}
          />

          {activeTab === "calendar" && (
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                size="sm"
                options={[
                  { value: "month" as const, label: "Monat" },
                  { value: "day" as const, label: "Tag" },
                ]}
                value={calendarMode}
                onChange={setCalendarMode}
              />

              {calendarMode === "month" ? (
                <div className="hidden items-center gap-1.5 md:flex">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                    title="Vorheriger Monat"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="min-w-[132px] text-center text-[13px] font-semibold">
                    {MONTHS_DE[viewMonth]} {viewYear}
                  </span>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                    title="Nächster Monat"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewYear(today.getFullYear());
                      setViewMonth(today.getMonth());
                    }}
                    className="rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    Heute
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date(calDayDate);
                      d.setDate(d.getDate() - 1);
                      setCalDayDate(d);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalDayDate(new Date())}
                    className="rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    Heute
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date(calDayDate);
                      d.setDate(d.getDate() + 1);
                      setCalDayDate(d);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === "timetable" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftPlanDay(-1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setPlanDate(new Date())}
                className="rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                Heute
              </button>
              <button
                type="button"
                onClick={() => shiftPlanDay(1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={vpSyncing}
                onClick={handleSyncVpNow}
                className="ml-1 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
                title="Live-Plan von VpMobil24 aktualisieren"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${vpSyncing ? "animate-spin" : ""}`} />
                VpMobil
              </button>
              <button
                type="button"
                onClick={() => setShowFilter((f) => !f)}
                className="ml-1 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: showFilter
                    ? "var(--accent-soft)"
                    : "var(--bg-surface)",
                  borderColor: showFilter
                    ? "var(--accent-border)"
                    : "var(--border)",
                  color: showFilter
                    ? "var(--accent)"
                    : "var(--text-secondary)",
                }}
              >
                <Filter className="h-3.5 w-3.5" />
                Kurs-Filter
                {vp_hidden_courses.length > 0 && (
                  <span className="tabular-nums">
                    ({vp_hidden_courses.length} aus)
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* === TAB 1: KALENDER (MONAT AUF DESKTOP, ENTWURF A WOCHENLEISTE + AGENDA AUF HANDY) === */}
        {activeTab === "calendar" && calendarMode === "month" && (
          <>
          {/* === MOBILE ENTWURF A: Kompakte 7-Tage-Wochenleiste + luftige Tages-Agenda === */}
          <div
            key="calendar-mobile-week"
            className="animate-page-enter mt-4 overflow-hidden rounded-xl border md:hidden"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-card)",
            }}
            onTouchStart={(e) => {
              mobileSwipeXRef.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              const startX = mobileSwipeXRef.current;
              mobileSwipeXRef.current = null;
              const endX = e.changedTouches[0]?.clientX;
              if (startX === null || endX === undefined) return;
              const dx = endX - startX;
              if (Math.abs(dx) < 55) return;
              const next = new Date(calDayDate);
              next.setDate(next.getDate() + (dx < 0 ? 7 : -7));
              setCalDayDate(next);
              setViewYear(next.getFullYear());
              setViewMonth(next.getMonth());
            }}
          >
            {(() => {
              const weekDays = getWeekDaysMondayFirst(calDayDate);
              const weekNum = getIsoWeekNumber(calDayDate);
              const selectedIso = toIsoDate(calDayDate);
              const selectedHoliday = findHolidayForDate(selectedIso, cached_holidays);
              const selectedItems = termineByDate.get(selectedIso) ?? [];
              const allDayItems = selectedItems.filter(
                (t) =>
                  !t.start ||
                  !t.ende ||
                  (t.endDatum && t.endDatum > t.datum)
              );
              const timedItems = selectedItems.filter(
                (t) =>
                  Boolean(t.start && t.ende) &&
                  !(t.endDatum && t.endDatum > t.datum)
              );
              const wkKey = toPlanWeekdayKey(calDayDate);
              const stdSlots = vp_standard_plan[wkKey] ?? [];
              const liveSlots = vp_live_days?.[selectedIso];
              const isWeekend = calDayDate.getDay() === 0 || calDayDate.getDay() === 6;
              const mergedSlots =
                isWeekend || selectedHoliday
                  ? []
                  : liveSlots && liveSlots.length > 0
                    ? mergeLiveWithStandardCancellations(liveSlots, stdSlots, vp_hidden_courses)
                    : stdSlots;
              const timeline = buildDayTimeline(mergedSlots, [], vp_hidden_courses);
              const usedTimedIds = new Set<number>();

              const shiftWeek = (deltaDays: number) => {
                const next = new Date(calDayDate);
                next.setDate(next.getDate() + deltaDays);
                setCalDayDate(next);
                setViewYear(next.getFullYear());
                setViewMonth(next.getMonth());
              };

              return (
                <>
                  {/* Wochen-Header */}
                  <div
                    className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-[10.5px] font-semibold tracking-[0.06em] uppercase"
                        style={{ color: "var(--text-muted)" }}
                      >
                        KW {String(weekNum).padStart(2, "0")}
                      </div>
                      <div className="truncate text-[14.5px] font-semibold">
                        {MONTHS_DE[calDayDate.getMonth()]} {calDayDate.getFullYear()}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => shiftWeek(-7)}
                        aria-label="Vorherige Woche"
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
                        onClick={() => {
                          const now = new Date();
                          setCalDayDate(now);
                          setViewYear(now.getFullYear());
                          setViewMonth(now.getMonth());
                        }}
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
                        onClick={() => shiftWeek(7)}
                        aria-label="Nächste Woche"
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

                  {/* 7-Tage-Wochenleiste */}
                  <div
                    className="grid grid-cols-7 gap-1 border-b px-2 py-2"
                    style={{
                      borderColor: "var(--border)",
                      background: "var(--bg-app)",
                    }}
                  >
                    {weekDays.map((d, i) => {
                      const iso = toIsoDate(d);
                      const isSel = iso === selectedIso;
                      const isTodayCell = iso === todayIso;
                      const items = termineByDate.get(iso) ?? [];
                      const hol = findHolidayForDate(iso, cached_holidays);
                      const hasImp = items.some(
                        (t) => t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase())
                      );
                      const hasNorm = items.some(
                        (t) => !(t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase()))
                      );
                      const isWknd = i >= 5;

                      return (
                        <button
                          key={iso}
                          type="button"
                          onClick={() => {
                            setCalDayDate(d);
                            setViewYear(d.getFullYear());
                            setViewMonth(d.getMonth());
                          }}
                          className="flex flex-col items-center gap-1 rounded-xl py-2 transition-all active:scale-95"
                          style={{
                            background: isSel ? "var(--accent)" : "transparent",
                            color: isSel
                              ? "#fff"
                              : isTodayCell
                                ? "var(--accent)"
                                : isWknd
                                  ? "var(--text-muted)"
                                  : "var(--text-primary)",
                            boxShadow:
                              !isSel && isTodayCell
                                ? "inset 0 0 0 1px var(--accent-border)"
                                : "none",
                          }}
                        >
                          <span
                            className="text-[10px] font-medium uppercase"
                            style={{
                              opacity: isSel ? 0.9 : 0.72,
                            }}
                          >
                            {WEEKDAYS_SHORT_DE[i]}
                          </span>
                          <span className="text-[13px] font-semibold leading-none tabular-nums">
                            {d.getDate()}
                          </span>
                          <span className="flex h-[5px] items-center justify-center gap-0.5">
                            {hol && (
                              <span
                                className="h-[5px] w-[5px] rounded-full"
                                style={{
                                  background: isSel ? "#fff" : "var(--success)",
                                }}
                              />
                            )}
                            {hasImp && (
                              <span
                                className="h-[5px] w-[5px] rounded-full"
                                style={{
                                  background: isSel ? "#fff" : "var(--highlight)",
                                }}
                              />
                            )}
                            {hasNorm && (
                              <span
                                className="h-[5px] w-[5px] rounded-full"
                                style={{
                                  background: isSel
                                    ? "rgba(255,255,255,0.8)"
                                    : "var(--accent)",
                                }}
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Tages-Agenda header */}
                  <div
                    className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold">
                        {formatGermanFullDate(calDayDate)}
                      </div>
                      {selectedHoliday && (
                        <div
                          className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium"
                          style={{ color: "var(--success)" }}
                        >
                          {selectedHoliday.name}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openNewDrawer(selectedIso)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium text-white transition-opacity active:opacity-85"
                      style={{ background: "var(--accent)" }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Neu
                    </button>
                  </div>

                  {/* Agenda-Einträge */}
                  <div className="space-y-2 px-3.5 pb-4">
                    {/* Ganztägige & mehrtägige Termine */}
                    {allDayItems.map((t) => {
                      const isImp =
                        t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => openEditDrawer(t)}
                          className="flex w-full items-stretch gap-2.5 rounded-xl border p-3 text-left transition-colors active:bg-[var(--bg-subtle)]"
                          style={{
                            background: isImp
                              ? "var(--highlight-soft)"
                              : "var(--accent-soft)",
                            borderColor: isImp
                              ? "var(--highlight-border)"
                              : "var(--accent-border)",
                          }}
                        >
                          <div
                            className="w-1 shrink-0 rounded-full"
                            style={{
                              background: isImp
                                ? "var(--highlight)"
                                : "var(--accent)",
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                              <span className="break-words text-[13px] font-semibold">
                                {t.typ}
                                {t.fach && t.fach !== "Allgemein"
                                  ? ` · ${t.fach}`
                                  : ""}
                              </span>
                              <span
                                className="shrink-0 text-[11px] font-medium"
                                style={{ color: "var(--text-muted)" }}
                              >
                                {t.endDatum && t.endDatum > t.datum
                                  ? `${t.datum.slice(8)}.${t.datum.slice(5, 7)}.–${t.endDatum.slice(8)}.${t.endDatum.slice(5, 7)}.`
                                  : "Ganztägig"}
                              </span>
                            </div>
                            <div
                              className="mt-0.5 break-words text-[12.5px]"
                              style={{ color: "var(--text-primary)" }}
                            >
                              {t.titel}
                            </div>
                            {t.notiz && (
                              <div
                                className="mt-1 break-words text-[11.5px]"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                {t.notiz}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}

                    {/* Stunden, Pausen & überlappende zeitliche Termine */}
                    {timeline.map((entry, idx) => {
                      if (entry.kind === "break") {
                        return (
                          <div
                            key={`brk-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-xl border border-dashed px-3 py-2 text-[11.5px]"
                            style={{
                              borderColor: "var(--border-strong)",
                              color: "var(--text-muted)",
                            }}
                          >
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <Coffee className="h-3.5 w-3.5" />
                              {entry.label} ({entry.minutes} Min.)
                            </span>
                            <span className="tabular-nums">
                              {entry.start}–{entry.ende}
                            </span>
                          </div>
                        );
                      }

                      const slot = entry.slot;
                      const cancelled = isLessonCancelled(slot);
                      const courseInfo = formatCourseDisplay(slot.fach);
                      const overlapping = timedItems.filter((t) => {
                        if (t.stunde && t.stunde === slot.stunde) return true;
                        if (slot.start && slot.ende && t.start && t.ende) {
                          return t.start < slot.ende && t.ende > slot.start;
                        }
                        return false;
                      });
                      overlapping.forEach((t) => usedTimedIds.add(t.id));

                      if (overlapping.length > 0) {
                        return overlapping.map((t) => {
                          const isImp =
                            t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                          return (
                            <button
                              key={`ov-${idx}-${t.id}`}
                              type="button"
                              onClick={() => openEditDrawer(t)}
                              className="flex w-full items-stretch gap-2.5 rounded-xl border p-3 text-left transition-colors active:bg-[var(--bg-subtle)]"
                              style={{
                                background: isImp
                                  ? "var(--highlight-soft)"
                                  : "var(--accent-soft)",
                                borderColor: isImp
                                  ? "var(--highlight-border)"
                                  : "var(--accent-border)",
                              }}
                            >
                              <div
                                className="w-1 shrink-0 rounded-full"
                                style={{
                                  background: isImp
                                    ? "var(--highlight)"
                                    : "var(--accent)",
                                }}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                                  <span className="break-words text-[13px] font-semibold">
                                    {slot.stunde}. {courseInfo.name || slot.fach} · {t.typ}
                                  </span>
                                  <span className="shrink-0 text-[11px] font-medium tabular-nums" style={{ color: "var(--text-muted)" }}>
                                    {t.start}–{t.ende}
                                  </span>
                                </div>
                                <div className="mt-0.5 break-words text-[12.5px]">
                                  {t.titel}
                                </div>
                                <div
                                  className="mt-1 flex flex-wrap gap-x-2 text-[11px]"
                                  style={{ color: "var(--text-secondary)" }}
                                >
                                  {slot.raum && <span>Raum {slot.raum}</span>}
                                  {slot.lehrer && <span>{slot.lehrer}</span>}
                                </div>
                                {t.notiz && (
                                  <div
                                    className="mt-1 break-words text-[11.5px]"
                                    style={{ color: "var(--text-secondary)" }}
                                  >
                                    {t.notiz}
                                  </div>
                                )}
                              </div>
                            </button>
                          );
                        });
                      }

                      return (
                        <div
                          key={`les-${idx}`}
                          className="flex items-stretch gap-2.5 rounded-xl border px-3 py-2.5"
                          style={{
                            background: cancelled
                              ? "var(--warn-soft)"
                              : "var(--bg-app)",
                            borderColor: cancelled
                              ? "var(--warn-border)"
                              : "var(--border)",
                          }}
                        >
                          <div
                            className="w-1 shrink-0 rounded-full"
                            style={{
                              background: cancelled
                                ? "var(--warn)"
                                : "var(--border-strong)",
                            }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`truncate text-[13px] font-medium ${cancelled ? "line-through opacity-80" : ""}`}
                              >
                                {slot.stunde}. {courseInfo.name || slot.fach}
                              </span>
                              <span
                                className="shrink-0 text-[11px] tabular-nums"
                                style={{ color: "var(--text-muted)" }}
                              >
                                {slot.start}–{slot.ende}
                              </span>
                            </div>
                            <div
                              className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px]"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {cancelled ? (
                                <span
                                  className="font-semibold"
                                  style={{ color: "var(--warn)" }}
                                >
                                  {getCancellationBadgeLabel(slot)}
                                </span>
                              ) : (
                                <>
                                  {slot.raum && <span>Raum {slot.raum}</span>}
                                  {slot.lehrer && <span>{slot.lehrer}</span>}
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {/* Zeitliche Termine außerhalb von Schulstunden */}
                    {timedItems
                      .filter((t) => !usedTimedIds.has(t.id))
                      .map((t) => {
                        const isImp =
                          t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                        return (
                          <button
                            key={`free-${t.id}`}
                            type="button"
                            onClick={() => openEditDrawer(t)}
                            className="flex w-full items-stretch gap-2.5 rounded-xl border p-3 text-left transition-colors active:bg-[var(--bg-subtle)]"
                            style={{
                              background: isImp
                                ? "var(--highlight-soft)"
                                : "var(--accent-soft)",
                              borderColor: isImp
                                ? "var(--highlight-border)"
                                : "var(--accent-border)",
                            }}
                          >
                            <div
                              className="w-1 shrink-0 rounded-full"
                              style={{
                                background: isImp
                                  ? "var(--highlight)"
                                  : "var(--accent)",
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                                <span className="break-words text-[13px] font-semibold">
                                  {t.typ}
                                  {t.fach && t.fach !== "Allgemein"
                                    ? ` · ${t.fach}`
                                    : ""}
                                </span>
                                <span
                                  className="shrink-0 text-[11px] font-medium tabular-nums"
                                  style={{ color: "var(--text-muted)" }}
                                >
                                  {t.start}–{t.ende}
                                </span>
                              </div>
                              <div className="mt-0.5 break-words text-[12.5px]">
                                {t.titel}
                              </div>
                              {t.notiz && (
                                <div
                                  className="mt-1 break-words text-[11.5px]"
                                  style={{ color: "var(--text-secondary)" }}
                                >
                                  {t.notiz}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}

                    {selectedItems.length === 0 && timeline.length === 0 && (
                      <div
                        className="rounded-xl border border-dashed px-4 py-6 text-center text-[12.5px]"
                        style={{
                          borderColor: "var(--border-strong)",
                          color: "var(--text-muted)",
                        }}
                      >
                        Keine Stunden oder Termine an diesem Tag.
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>

          {/* === DESKTOP: Klassische 7-Spalten Monatsansicht === */}
          <div
            key="calendar-month"
            className="animate-page-enter mt-4 hidden overflow-hidden rounded-xl border md:block"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            {/* Wochentags-Header */}
            <div
              className="grid grid-cols-7 border-b"
              style={{ borderColor: "var(--border)" }}
            >
              {WEEKDAYS_SHORT_DE.map((wd) => (
                <div
                  key={wd}
                  className="px-2 py-2 text-center text-[11px] font-semibold tracking-[0.04em] uppercase"
                  style={{ color: "var(--text-muted)" }}
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Tages-Zellen (Klick = Tages-Detail, Ziehen = Zeitraum Von–Bis markieren!) */}
            <div
              className="grid grid-cols-7 select-none"
              onMouseUp={finishCalendarDrag}
              onMouseLeave={() => {
                if (calDragStart) {
                  setCalDragStart(null);
                  setCalDragCurr(null);
                }
              }}
            >
              {monthCells.map((cell, idx) => {
                const isToday = cell.iso === todayIso;
                const dayItems = termineByDate.get(cell.iso) ?? [];
                const holiday = findHolidayForDate(cell.iso, cached_holidays);
                const colBorder = (idx + 1) % 7 !== 0;
                const rowBorder = idx < monthCells.length - 7;
                const isDragged =
                  calDragRange !== null &&
                  cell.iso >= calDragRange[0] &&
                  cell.iso <= calDragRange[1];

                return (
                  <div
                    key={cell.iso}
                    data-drop-iso={cell.iso}
                    onMouseDown={(e) => {
                      if (e.button !== 0 || pointerDragRef.current !== null) return;
                      if ((e.target as HTMLElement).closest("[data-stop-cal-drag]")) {
                        return;
                      }
                      setCalDragStart(cell.iso);
                      setCalDragCurr(cell.iso);
                    }}
                    onMouseEnter={() => {
                      if (calDragStart && pointerDragRef.current === null) {
                        setCalDragCurr(cell.iso);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        setDayOverlayIso(cell.iso);
                      }
                    }}
                    className="group flex min-h-[96px] cursor-pointer flex-col p-2 text-left transition-all hover:bg-[var(--bg-subtle)] md:min-h-[112px]"
                    style={{
                      background:
                        dropTargetIso === cell.iso
                          ? "var(--accent-soft)"
                          : isDragged
                            ? "var(--accent-soft)"
                            : holiday
                              ? "var(--success-soft)"
                              : "transparent",
                      borderRight: colBorder ? "1px solid var(--border)" : "none",
                      borderBottom: rowBorder ? "1px solid var(--border)" : "none",
                      boxShadow:
                        dropTargetIso === cell.iso
                          ? "inset 0 0 0 2px var(--accent)"
                          : isDragged
                            ? "inset 0 0 0 1px var(--accent-border)"
                            : "none",
                    }}
                  >
                    <div
                      className="flex w-full items-center justify-between"
                      style={{ opacity: cell.inMonth ? 1 : 0.42 }}
                    >
                      <span
                        className="inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[11.5px] font-semibold tabular-nums"
                        style={{
                          background: isToday ? "var(--accent)" : "transparent",
                          color: isToday ? "#fff" : "var(--text-secondary)",
                        }}
                      >
                        {cell.date.getDate()}
                      </span>
                      <button
                        type="button"
                        data-stop-cal-drag="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          openNewDrawer(cell.iso);
                        }}
                        title="Schnell Eintrag für diesen Tag hinzufügen"
                        className="hidden h-5 w-5 items-center justify-center rounded-md opacity-40 transition-all hover:bg-[var(--bg-hover)] hover:opacity-100 group-hover:opacity-85 sm:flex"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-1.5 flex w-full flex-col gap-1">
                      {holiday && (
                        <div
                          className="truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            background: "var(--bg-surface)",
                            color: "var(--success)",
                          }}
                          title={holiday.name}
                        >
                          {holiday.name}
                        </div>
                      )}
                      {dayItems.slice(0, holiday ? 2 : 3).map((t) => {
                        const isImp =
                          t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                        const isBeingDragged = draggingTerminId === t.id;
                        const hoverDetails = [
                          `${t.typ}${t.fach && t.fach !== "Allgemein" ? ` · ${t.fach}` : ""}: ${t.titel}`,
                          t.start ? `${t.start}–${t.ende}` : "Ganztägig",
                          t.raum ? `Raum ${t.raum}` : "",
                          t.notiz ? t.notiz : "",
                          "Ziehen zum Verschieben · Klick zum Bearbeiten",
                        ]
                          .filter(Boolean)
                          .join(" | ");
                        return (
                          <div
                            key={t.id}
                            data-stop-cal-drag="true"
                            onPointerDown={(e) => startTerminPointerDrag(e, t, "month")}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.stopPropagation();
                                openEditDrawer(t);
                              }
                            }}
                            className="group/pill flex cursor-grab touch-none select-none items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium transition-all hover:opacity-95 active:cursor-grabbing"
                            style={{
                              opacity: isBeingDragged ? 0.35 : 1,
                              background: isImp
                                ? "var(--highlight-soft)"
                                : "var(--accent-soft)",
                              color: isImp
                                ? "var(--highlight)"
                                : "var(--accent)",
                            }}
                            title={hoverDetails}
                          >
                            <GripVertical className="h-2.5 w-2.5 shrink-0 opacity-0 transition-opacity group-hover/pill:opacity-70" />
                            <span className="min-w-0 flex-1 truncate">
                              {t.stunde && t.stunde !== "Pause" && t.stunde !== "Freistunde" && t.stunde !== "Zeit"
                                ? `${t.stunde}. `
                                : ""}
                              {t.fach && t.fach !== "Allgemein"
                                ? `${t.fach}: `
                                : ""}
                              {t.titel}
                            </span>
                            <button
                              type="button"
                              data-stop-cal-drag="true"
                              data-pill-action="true"
                              aria-label={t.wichtig ? "Wichtig entfernen" : "Als wichtig markieren"}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateTermin({ ...t, wichtig: !t.wichtig });
                              }}
                              className="hidden shrink-0 rounded p-[1px] hover:bg-black/10 group-hover/pill:inline-flex"
                              title={t.wichtig ? "Markierung entfernen" : "Als wichtig markieren"}
                            >
                              <Star
                                className="h-2.5 w-2.5"
                                fill={t.wichtig ? "currentColor" : "none"}
                              />
                            </button>
                            <button
                              type="button"
                              data-stop-cal-drag="true"
                              data-pill-action="true"
                              aria-label="Termin löschen"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteTermin(t.id);
                                showToast(`„${t.titel}“ gelöscht.`);
                              }}
                              className="hidden shrink-0 rounded p-[1px] hover:bg-black/10 group-hover/pill:inline-flex"
                              title="Schnell löschen"
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </div>
                        );
                      })}
                      {dayItems.length > (holiday ? 2 : 3) && (
                        <span
                          className="px-1 text-[10px] font-medium"
                          style={{ color: "var(--text-muted)" }}
                        >
                          +{dayItems.length - (holiday ? 2 : 3)} weitere
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          </>
        )}

        {activeTab === "calendar" && calendarMode === "day" && (
          <div
            key="calendar-day"
            className="animate-page-enter mt-4 rounded-xl border p-4"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14.5px] font-semibold">
                  {formatGermanFullDate(calDayDate)}
                </h2>
                <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                  Durchgetakteter Tag – klicke auf eine Stunde oder Pause, um direkt einen Termin oder eine Erinnerung einzutragen.
                </p>
              </div>
              {calDayHoliday && (
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    background: "var(--success-soft)",
                    color: "var(--success)",
                  }}
                >
                  {calDayHoliday.name}
                </span>
              )}
            </div>

            {calDayTimeline.allDay.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {calDayTimeline.allDay.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onPointerDown={(e) => startTerminPointerDrag(e, t, "day")}
                    title="Auf eine Stunde oder Pause ziehen zum Einplanen"
                    className="inline-flex cursor-grab touch-none select-none items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium active:cursor-grabbing"
                    style={{
                      opacity: draggingTerminId === t.id ? 0.35 : 1,
                      background: "var(--highlight-soft)",
                      color: "var(--highlight)",
                    }}
                  >
                    <GripVertical className="h-3 w-3 opacity-70" />
                    Ganztägig · {t.typ}: {t.titel}
                  </button>
                ))}
              </div>
            )}

            {calDayHoliday ? (
              <div
                className="rounded-xl border py-10 text-center text-[13px]"
                style={{
                  background: "var(--success-soft)",
                  borderColor: "color-mix(in srgb, var(--success) 30%, transparent)",
                  color: "var(--success)",
                }}
              >
                {calDayHoliday.name} – kein regulärer Unterricht.
              </div>
            ) : calDayTimeline.items.length === 0 ? (
              <div
                className="py-10 text-center text-[13px]"
                style={{ color: "var(--text-muted)" }}
              >
                Keine Stunden an diesem Tag.
              </div>
            ) : (
              <div className="space-y-1.5">
                {calDayTimeline.items.map((item) => {
                  if (item.kind === "break") {
                    daySlotTargetsRef.current.set(item.key, {
                      stunde: item.label,
                      start: item.start,
                      ende: item.ende,
                      fach: item.label,
                    });
                    const isDropHere = dropTargetSlotKey === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        data-drop-slot-key={item.key}
                        onClick={() => openNewDrawer(calDayIso, item.start, item.label)}
                        className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-left text-[11.5px] transition-all hover:bg-[var(--bg-subtle)]"
                        style={{
                          background: isDropHere ? "var(--accent-soft)" : "transparent",
                          borderColor: isDropHere ? "var(--accent)" : "var(--border)",
                          color: isDropHere ? "var(--accent)" : "var(--text-muted)",
                        }}
                      >
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Coffee className="h-3.5 w-3.5 opacity-75" />
                          <span className="font-medium">{item.label}</span>
                          <span>
                            {item.start} – {item.ende} ({item.minutes} Min.)
                          </span>
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          {item.notes.map((n) => (
                            <span
                              key={n.id}
                              onPointerDown={(e) => startTerminPointerDrag(e, n, "day")}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex cursor-grab touch-none select-none items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium active:cursor-grabbing"
                              style={{
                                opacity: draggingTerminId === n.id ? 0.35 : 1,
                                background: "var(--highlight-soft)",
                                color: "var(--highlight)",
                              }}
                            >
                              <Bell className="h-2.5 w-2.5" />
                              {n.typ}: {n.titel}
                            </span>
                          ))}
                        </span>
                      </button>
                    );
                  }

                  const { slot, notes } = item;
                  const cancelled = isLessonCancelled(slot);
                  const display = formatCourseDisplay(slot.fach);
                  daySlotTargetsRef.current.set(item.key, {
                    stunde: slot.stunde,
                    start: slot.start,
                    ende: slot.ende,
                    raum: slot.raum,
                    fach: cancelled ? undefined : display.name,
                  });
                  const isDropHere = dropTargetSlotKey === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      data-drop-slot-key={item.key}
                      onClick={() =>
                        openNewDrawer(calDayIso, slot.start, cancelled ? "Allgemein" : display.name)
                      }
                      className="group w-full rounded-xl border px-3.5 py-2.5 text-left transition-all hover:bg-[var(--bg-subtle)]"
                      style={{
                        background: isDropHere
                          ? "var(--accent-soft)"
                          : cancelled
                            ? "var(--warn-soft)"
                            : "var(--bg-app)",
                        borderColor: isDropHere
                          ? "var(--accent)"
                          : cancelled
                            ? "var(--warn-border)"
                            : notes.length > 0
                              ? "var(--highlight-border)"
                              : "var(--border)",
                      }}
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className="w-6 shrink-0 text-[12px] font-semibold tabular-nums"
                          style={{ color: cancelled ? "var(--warn)" : "var(--text-muted)" }}
                        >
                          {slot.stunde}.
                        </span>
                        <span
                          className="w-[88px] shrink-0 text-[11.5px] font-medium tabular-nums"
                          style={{ color: cancelled ? "var(--warn)" : "var(--accent)" }}
                        >
                          {slot.start}–{slot.ende}
                        </span>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span
                            className={`truncate text-[13px] font-semibold ${cancelled ? "line-through" : ""}`}
                            style={{ color: cancelled ? "var(--warn)" : "var(--text-primary)" }}
                          >
                            {display.name}
                          </span>
                          {cancelled && (
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{ background: "var(--bg-surface)", color: "var(--warn)" }}
                            >
                              {getCancellationBadgeLabel(slot)}
                            </span>
                          )}
                        </div>
                        {slot.raum && !cancelled && (
                          <span
                            className="rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                            style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
                          >
                            R {slot.raum}
                          </span>
                        )}
                      </div>

                      {notes.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5 pl-9">
                          {notes.map((n) => (
                            <span
                              key={n.id}
                              onPointerDown={(e) => startTerminPointerDrag(e, n, "day")}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex cursor-grab touch-none select-none items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium active:cursor-grabbing"
                              style={{
                                opacity: draggingTerminId === n.id ? 0.35 : 1,
                                background: "var(--highlight-soft)",
                                color: "var(--highlight)",
                              }}
                            >
                              <GripVertical className="h-2.5 w-2.5 opacity-60" />
                              {n.typ}: {n.titel}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* === TAB 2: STUNDENPLAN === */}
        {activeTab === "timetable" && (
          <div key="timetable" className="animate-page-enter mt-4 space-y-3">
            {showFilter && (
              <div
                className="animate-slide-up-soft rounded-xl border p-4"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                }}
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold">
                    Sichtbare Kurse (ausgeblendete werden dauerhaft gefiltert)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowFilter(false)}
                    className="rounded p-1 hover:bg-[var(--bg-hover)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {vp_known_courses.map((course) => {
                    const visible = !vp_hidden_courses.some(
                      (c) => c.trim() === course.trim()
                    );
                    return (
                      <button
                        key={course}
                        type="button"
                        onClick={() => toggleCourseHidden(course)}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors"
                        style={{
                          background: visible
                            ? "var(--accent-soft)"
                            : "var(--bg-subtle)",
                          borderColor: visible
                            ? "var(--accent-border)"
                            : "var(--border)",
                          color: visible
                            ? "var(--accent)"
                            : "var(--text-muted)",
                          textDecoration: visible ? "none" : "line-through",
                        }}
                      >
                        {visible && <Check className="h-3 w-3" />}
                        {course}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div
              className="rounded-xl border p-4"
              style={{
                background: "var(--bg-surface)",
                borderColor: "var(--border)",
                boxShadow: "var(--shadow-card)",
              }}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[14px] font-semibold">
                      {formatGermanFullDate(planDate)}
                    </h2>
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
                      style={{
                        background: planHoliday
                          ? "var(--success-soft)"
                          : isLiveDay
                            ? "var(--success-soft)"
                            : "var(--bg-subtle)",
                        color: planHoliday
                          ? "var(--success)"
                          : isLiveDay
                            ? "var(--success)"
                            : "var(--text-muted)",
                      }}
                    >
                      {planHoliday
                        ? planHoliday.name
                        : isLiveDay
                          ? "Live-Plan"
                          : "Standard-Plan"}
                    </span>
                  </div>
                  <p
                    className="text-[11.5px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {planHoliday
                      ? "Schulferien – kein regulärer Unterricht."
                      : isLiveDay
                        ? "Tagesaktuell inkl. Ausfällen & Freistunden (Erinnerungen stehen im Kalender)."
                        : "Noch kein Live-Plan verfügbar – es wird dein normaler Standard-Plan (gefiltert, ohne Ausfälle) gezeigt."}
                  </p>
                </div>
              </div>

              {planHoliday ? (
                <div
                  className="rounded-xl border py-12 text-center text-[13.5px] font-medium"
                  style={{
                    background: "var(--success-soft)",
                    borderColor: "color-mix(in srgb, var(--success) 30%, transparent)",
                    color: "var(--success)",
                  }}
                >
                  {planHoliday.name}
                </div>
              ) : planTimeline.length === 0 ? (
                <div
                  className="flex flex-col items-center justify-center py-12 text-center text-[13px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  <Calendar className="mb-2 h-5 w-5 opacity-60" />
                  Keine Stunden an diesem Tag (Wochenende oder alle Kurse
                  ausgeblendet).
                </div>
              ) : (
                <div className="space-y-1.5">
                  {planTimeline.map((item) => {
                  if (item.kind === "break") {
                    return (
                      <div
                        key={item.key}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] tabular-nums"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <Coffee className="h-3.5 w-3.5 opacity-75" />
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
                  const changed = !cancelled && Boolean(slot.geaendert);
                  return (
                    <div
                      key={item.key}
                      className="w-full rounded-xl border px-3.5 py-3"
                      style={{
                        background: cancelled ? "var(--warn-soft)" : "var(--bg-app)",
                        borderColor: cancelled
                          ? "var(--warn-border)"
                          : changed
                            ? "var(--highlight-border)"
                            : "var(--border)",
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 sm:flex-nowrap sm:gap-3">
                        <span
                          className="w-11 shrink-0 text-[12px] font-semibold tabular-nums sm:w-12"
                          style={{ color: cancelled ? "var(--warn)" : "var(--text-muted)" }}
                        >
                          {cancelled ? `${slot.stunde}. Std` : `${slot.stunde}.`}
                        </span>
                        <span
                          className="shrink-0 text-[12px] font-medium tabular-nums sm:w-[92px]"
                          style={{ color: cancelled ? "var(--warn)" : "var(--accent)" }}
                        >
                          {slot.start}–{slot.ende}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                          <span
                            className="whitespace-normal break-words text-[13.5px] font-semibold"
                            style={{ color: cancelled ? "var(--warn)" : "var(--text-primary)" }}
                          >
                            {display.name && display.name !== "---" ? display.name : "Stunde"}
                          </span>
                          {display.level && (
                            <span
                              className="shrink-0 rounded px-1.5 py-[1px] text-[9.5px] font-semibold tracking-[0.03em]"
                              style={{
                                background: cancelled
                                  ? "var(--bg-surface)"
                                  : display.level === "LK"
                                    ? "var(--accent-soft)"
                                    : "var(--bg-subtle)",
                                color: cancelled
                                  ? "var(--warn)"
                                  : display.level === "LK"
                                    ? "var(--accent)"
                                    : "var(--text-muted)",
                              }}
                            >
                              {display.level}
                            </span>
                          )}
                          {cancelled && (
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.03em]"
                              style={{
                                background: "var(--warn)",
                                color: "#fff",
                              }}
                            >
                              {getCancellationBadgeLabel(slot)}
                            </span>
                          )}
                          {changed && slot.info && (
                            <span
                              className="whitespace-normal break-words rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                background: "var(--highlight-soft)",
                                color: "var(--highlight)",
                              }}
                            >
                              {slot.info}
                            </span>
                          )}
                        </div>
                        {slot.raum && !cancelled && (
                          <span
                            className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums"
                            style={{
                              background: "var(--bg-subtle)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            Raum {slot.raum}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* === TAB 3: LISTE === */}
        {activeTab === "list" && (
          <div
            key="list"
            className="animate-page-enter mt-4 overflow-hidden rounded-xl border"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            {sortedListTermine.length === 0 ? (
              <div
                className="py-12 text-center text-[13px]"
                style={{ color: "var(--text-muted)" }}
              >
                Noch keine Termine eingetragen.
              </div>
            ) : (
              <div className="hairline-list">
                {sortedListTermine.map((t) => {
                  const isImp =
                    t.wichtig || IMPORTANT_TYPES.has(t.typ.toLowerCase());
                  return (
                    <div
                      key={t.id}
                      onClick={() => openEditDrawer(t)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          openEditDrawer(t);
                        }
                      }}
                      className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-[var(--bg-subtle)] sm:flex-row sm:items-center sm:gap-3"
                    >
                      <div className="flex items-center justify-between gap-2 sm:w-[140px] sm:shrink-0 sm:block">
                        <div className="tabular-nums">
                          <div className="text-[12.5px] font-semibold">
                            {t.endDatum && t.endDatum > t.datum
                              ? `${formatShortDate(t.datum).slice(0, 6)}–${formatShortDate(t.endDatum)}`
                              : formatShortDate(t.datum)}
                          </div>
                          <div
                            className="text-[11px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.start
                              ? `${
                                  t.stunde
                                    ? `${
                                        t.stunde === "Pause" ||
                                        t.stunde === "Freistunde"
                                          ? t.stunde
                                          : `${t.stunde}.`
                                      } · `
                                    : ""
                                }${t.start}–${t.ende}`
                              : "Ganztägig"}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 sm:hidden">
                          <span
                            className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              background: isImp
                                ? "var(--highlight-soft)"
                                : "var(--accent-soft)",
                              color: isImp ? "var(--highlight)" : "var(--accent)",
                            }}
                          >
                            {t.typ}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteTermin(t.id);
                              showToast("Termin gelöscht.");
                            }}
                            className="rounded-md p-1.5 transition-colors hover:bg-[var(--warn-soft)]"
                            style={{ color: "var(--text-muted)" }}
                            title="Löschen"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <span
                        className="hidden shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium sm:inline-block"
                        style={{
                          background: isImp
                            ? "var(--highlight-soft)"
                            : "var(--accent-soft)",
                          color: isImp ? "var(--highlight)" : "var(--accent)",
                        }}
                      >
                        {t.typ}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="whitespace-normal break-words text-[13.5px] font-medium leading-snug sm:text-[13px]">
                          {t.fach && t.fach !== "Allgemein"
                            ? `${t.fach} — ${t.titel}`
                            : t.titel}
                        </div>
                        {t.notiz && (
                          <div
                            className="mt-0.5 whitespace-normal break-words text-[12px] leading-snug sm:text-[11.5px]"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.notiz}
                          </div>
                        )}
                      </div>

                      <span
                        className="w-fit shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          borderColor: "var(--border)",
                          color:
                            t.google_id === "Google Sync"
                              ? "var(--accent)"
                              : "var(--text-muted)",
                        }}
                      >
                        {t.google_id}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteTermin(t.id);
                          showToast("Termin gelöscht.");
                        }}
                        className="hidden shrink-0 rounded-md p-1.5 transition-colors hover:bg-[var(--warn-soft)] sm:inline-flex"
                        style={{ color: "var(--text-muted)" }}
                        title="Löschen"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* === SCHWEBENDE TAGES-DETAILANSICHT ÜBER DEM KALENDER === */}
      {dayOverlayIso && overlayData && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 md:p-8"
          style={{
            paddingTop: "calc(var(--safe-top) + 1rem)",
            paddingBottom: "calc(var(--safe-bottom) + 1rem)",
          }}
        >
          <div
            className="animate-fade-in absolute inset-0 bg-black/40"
            onClick={() => setDayOverlayIso(null)}
          />
          <div
            className="animate-slide-up-soft relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-pop)",
            }}
          >
            <div
              className="flex items-center justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: "var(--border)" }}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-[17px] font-semibold">
                    {formatGermanFullDate(overlayData.dateObj)}
                  </h2>
                  {overlayData.holiday && (
                    <span
                      className="rounded-md px-2 py-0.5 text-[10.5px] font-semibold"
                      style={{
                        background: "var(--success-soft)",
                        color: "var(--success)",
                      }}
                    >
                      {overlayData.holiday.name}
                    </span>
                  )}
                </div>
                <p
                  className="mt-0.5 text-[11.5px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Klicke auf eine Stunde, Pause oder „+ Eintrag“, um Zeiten &amp; Termine zu planen.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => openNewDrawer(dayOverlayIso)}
                  className="inline-flex h-10 items-center gap-1 rounded-xl px-3.5 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 md:h-9"
                  style={{ background: "var(--accent)" }}
                >
                  <Plus className="h-4 w-4" />
                  Eintrag
                </button>
                <button
                  type="button"
                  aria-label="Schließen"
                  onClick={() => setDayOverlayIso(null)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border transition-colors hover:bg-[var(--bg-hover)] md:h-9 md:w-9"
                  style={{
                    background: "var(--bg-subtle)",
                    borderColor: "var(--border)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <X className="h-5 w-5" strokeWidth={2.2} />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {overlayData.multiOrAllDay.length > 0 && (
                <div className="space-y-1.5">
                  {overlayData.multiOrAllDay.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => openEditDrawer(t)}
                      className="flex w-full flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)] sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                      style={{
                        background: "var(--accent-soft)",
                        borderColor: "var(--accent-border)",
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className="whitespace-normal break-words text-[13px] font-semibold leading-snug"
                          style={{ color: "var(--accent)" }}
                        >
                          {t.typ}: {t.titel}
                        </div>
                        {t.notiz && (
                          <div
                            className="mt-0.5 whitespace-normal break-words text-[11.5px] leading-snug"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            {t.notiz}
                          </div>
                        )}
                        <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: "var(--text-secondary)" }}>
                          {t.endDatum && t.endDatum > t.datum
                            ? `${formatShortDate(t.datum)} – ${formatShortDate(t.endDatum)}`
                            : "Ganztägig"}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium" style={{ color: "var(--accent)" }}>
                        Bearbeiten
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {overlayData.freeBlocks.length > 0 && (
                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-semibold tracking-[0.04em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Geplante Zeiten
                  </div>
                  {overlayData.freeBlocks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => openEditDrawer(t)}
                      className="flex w-full flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)] sm:flex-row sm:items-center sm:gap-3"
                      style={{
                        background: "var(--bg-app)",
                        borderColor: "var(--highlight-border)",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 sm:contents">
                        <span
                          className="shrink-0 text-[12px] font-medium tabular-nums sm:w-[88px]"
                          style={{ color: "var(--highlight)" }}
                        >
                          {t.start}–{t.ende}
                        </span>
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium sm:order-3"
                          style={{
                            background: "var(--highlight-soft)",
                            color: "var(--highlight)",
                          }}
                        >
                          {t.typ}
                        </span>
                      </div>
                      <div className="min-w-0 flex-1 sm:order-2">
                        <div className="whitespace-normal break-words text-[13px] font-semibold leading-snug">
                          {t.titel}
                        </div>
                        {t.notiz && (
                          <div
                            className="mt-0.5 whitespace-normal break-words text-[11.5px] leading-snug"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t.notiz}
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {overlayData.holiday ? (
                <div
                  className="rounded-xl border py-8 text-center text-[13px]"
                  style={{
                    background: "var(--success-soft)",
                    borderColor: "color-mix(in srgb, var(--success) 30%, transparent)",
                    color: "var(--success)",
                  }}
                >
                  {overlayData.holiday.name} – kein regulärer Unterricht.
                </div>
              ) : overlayData.timelineItems.length === 0 ? (
                overlayData.multiOrAllDay.length === 0 &&
                overlayData.freeBlocks.length === 0 && (
                  <div
                    className="py-10 text-center text-[13px]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Noch keine Stunden oder Einträge an diesem Tag.
                  </div>
                )
              ) : (
                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-semibold tracking-[0.04em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Stunden &amp; Pausen
                  </div>
                  {overlayData.timelineItems.map((item) => {
                    if (item.kind === "break") {
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => openNewDrawer(dayOverlayIso, item.start, item.label)}
                          className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-left text-[11.5px] transition-colors hover:bg-[var(--bg-subtle)]"
                          style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
                        >
                          <span className="inline-flex items-center gap-1.5 tabular-nums">
                            <Coffee className="h-3.5 w-3.5 opacity-75" />
                            <span className="font-medium">{item.label}</span>
                            <span>
                              {item.start} – {item.ende} ({item.minutes} Min.)
                            </span>
                          </span>
                          <span className="flex flex-wrap gap-1">
                            {item.notes.map((n) => (
                              <span
                                key={n.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditDrawer(n);
                                }}
                                className="rounded px-1.5 py-0.5 text-[10.5px] font-medium"
                                style={{
                                  background: "var(--highlight-soft)",
                                  color: "var(--highlight)",
                                }}
                              >
                                {n.typ}: {n.titel}
                              </span>
                            ))}
                          </span>
                        </button>
                      );
                    }

                    const { slot, notes } = item;
                    const cancelled = isLessonCancelled(slot);
                    const display = formatCourseDisplay(slot.fach);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() =>
                          openNewDrawer(dayOverlayIso, slot.start, cancelled ? "Allgemein" : display.name)
                        }
                        className="w-full rounded-xl border px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                        style={{
                          background: cancelled ? "var(--warn-soft)" : "var(--bg-app)",
                          borderColor: cancelled
                            ? "var(--warn-border)"
                            : notes.length > 0
                              ? "var(--highlight-border)"
                              : "var(--border)",
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 sm:flex-nowrap sm:gap-3">
                          <span
                            className="w-10 shrink-0 text-[11.5px] font-semibold tabular-nums"
                            style={{ color: cancelled ? "var(--warn)" : "var(--text-muted)" }}
                          >
                            {slot.stunde}. Std
                          </span>
                          <span
                            className="shrink-0 text-[11.5px] font-medium tabular-nums sm:w-[84px]"
                            style={{ color: cancelled ? "var(--warn)" : "var(--accent)" }}
                          >
                            {slot.start}–{slot.ende}
                          </span>
                          <span
                            className="min-w-0 flex-1 whitespace-normal break-words text-[13px] font-semibold"
                            style={{ color: cancelled ? "var(--warn)" : "var(--text-primary)" }}
                          >
                            {display.name && display.name !== "---" ? display.name : "Stunde"}
                          </span>
                          {cancelled ? (
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold uppercase"
                              style={{ background: "var(--warn)", color: "#fff" }}
                            >
                              {getCancellationBadgeLabel(slot)}
                            </span>
                          ) : (
                            slot.raum && (
                              <span
                                className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                                style={{ background: "var(--bg-subtle)", color: "var(--text-secondary)" }}
                              >
                                R {slot.raum}
                              </span>
                            )
                          )}
                        </div>
                        {notes.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5 sm:pl-[136px]">
                            {notes.map((n) => (
                              <span
                                key={n.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditDrawer(n);
                                }}
                                className="max-w-full whitespace-normal break-words rounded px-2 py-0.5 text-left text-[11px] font-medium"
                                style={{
                                  background: "var(--highlight-soft)",
                                  color: "var(--highlight)",
                                }}
                              >
                                {n.typ}: {n.titel}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* === SLIDE-IN OVERLAY (TERMIN ERSTELLEN / BEARBEITEN) === */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="animate-fade-in absolute inset-0 bg-black/35"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            className="animate-slide-in-right relative flex h-full w-full max-w-[420px] flex-col border-l"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-pop)",
              paddingBottom: "var(--safe-bottom)",
            }}
          >
            {/* Extra Leiste oben für Android-Statusleiste (Uhrzeit, WLAN, Akku) */}
            <div
              aria-hidden="true"
              className="shrink-0 md:hidden"
              style={{
                height: "var(--safe-top)",
                background: "var(--bg-surface)",
                borderBottom: "1px solid var(--border)",
              }}
            />
            <div
              className="flex items-center justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: "var(--border)" }}
            >
              <div>
                <h2 className="text-[16px] font-semibold">
                  {editingId !== null
                    ? "Eintrag bearbeiten"
                    : "Neuer Eintrag"}
                </h2>
                <p
                  className="text-[12px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {formatGermanFullDate(fromIsoDate(formDatum))}
                </p>
              </div>
              <button
                type="button"
                aria-label="Schließen"
                onClick={() => setDrawerOpen(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors hover:bg-[var(--bg-hover)] md:h-9 md:w-9"
                style={{
                  background: "var(--bg-subtle)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                <X className="h-5 w-5" strokeWidth={2.2} />
              </button>
            </div>

            <form
              onSubmit={handleSaveTermin}
              className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4"
            >
              {/* Typ-Pills */}
              <div>
                <label
                  className="mb-1.5 block text-[11.5px] font-medium"
                  style={{ color: "var(--text-muted)" }}
                >
                  Art des Eintrags
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {TERMIN_TYPES.map((type) => {
                    const active = formTyp === type;
                    return (
                      <button
                        key={type}
                        type="button"
                        onClick={() => {
                          setFormTyp(type);
                          if (IMPORTANT_TYPES.has(type.toLowerCase())) {
                            setFormWichtig(true);
                          }
                        }}
                        className="rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                        style={{
                          background: active
                            ? "var(--highlight-soft)"
                            : "var(--bg-subtle)",
                          borderColor: active
                            ? "var(--highlight-border)"
                            : "transparent",
                          color: active
                            ? "var(--highlight)"
                            : "var(--text-secondary)",
                        }}
                      >
                        {type}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Titel */}
              <div>
                <label
                  htmlFor="termin-title"
                  className="mb-1.5 block text-[11.5px] font-medium"
                  style={{ color: "var(--text-muted)" }}
                >
                  Titel / Bemerkung
                </label>
                <input
                  id="termin-title"
                  type="text"
                  autoFocus
                  lang="de"
                  spellCheck={true}
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  placeholder="z. B. Klausur Analysis oder Heft mitbringen"
                  value={formTitel}
                  onChange={(e) => setFormTitel(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-[13px] outline-none transition-colors focus:border-[var(--accent)]"
                  style={{
                    background: "var(--bg-subtle)",
                    borderColor: "var(--border)",
                    color: "var(--text-primary)",
                  }}
                />
                {(() => {
                  const check = analyzeGermanText(formTitel);
                  if (check.suggestions.length === 0) return null;
                  return (
                    <div
                      className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
                      style={{
                        background: "color-mix(in srgb, var(--accent) 8%, transparent)",
                        borderColor: "color-mix(in srgb, var(--accent) 28%, transparent)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <span className="min-w-0 truncate">
                        Korrektur:{" "}
                        <strong style={{ color: "var(--text-primary)" }}>
                          {check.suggestions
                            .slice(0, 3)
                            .map((s) => `${s.original} → ${s.replacement}`)
                            .join(", ")}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setFormTitel(check.corrected)}
                        className="shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-opacity hover:opacity-85"
                        style={{
                          background: "var(--accent)",
                          color: "var(--accent-fg, #fff)",
                        }}
                      >
                        Verbessern
                      </button>
                    </div>
                  );
                })()}
              </div>

              {/* Cleanes In-App-Datum / Zeitraum (kein weißes Windows-Popup mehr!) */}
              <div>
                <label
                  className="mb-1.5 block text-[11.5px] font-medium"
                  style={{ color: "var(--text-muted)" }}
                >
                  Datum (für mehrtägig einfach ziehen)
                </label>
                <CleanDatePicker
                  startDate={formDatum}
                  endDate={formEndDatum}
                  onChange={(start, end) => {
                    setFormDatum(start);
                    setFormEndDatum(end);
                    if (end) setFormSlotId("allday");
                  }}
                />
              </div>

              {/* Stunde / Pause / Eigene Uhrzeit */}
              {!(formEndDatum && formEndDatum > formDatum) && (
                <div>
                  <label
                    className="mb-1.5 block text-[11.5px] font-medium"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Stunde, Pause oder eigene Zeit
                  </label>
                  <CleanSelect
                    value={formSlotId}
                    options={drawerSlots.map((o) => ({
                      value: o.id,
                      label: o.label,
                      sublabel: o.sublabel,
                    }))}
                    onChange={(id) => {
                      setFormSlotId(id);
                      const matched = drawerSlots.find((o) => o.id === id);
                      if (matched?.fach && id !== "custom_time") {
                        setFormFach(matched.fach);
                      }
                    }}
                  />

                  {formSlotId === "custom_time" && (
                    <div className="mt-2.5 grid grid-cols-2 gap-3">
                      <div>
                        <label
                          className="mb-1 block text-[11px] font-medium"
                          style={{ color: "var(--text-muted)" }}
                        >
                          Von (Uhrzeit)
                        </label>
                        <CleanTimePicker
                          value={formCustomStart}
                          onChange={setFormCustomStart}
                        />
                      </div>
                      <div>
                        <label
                          className="mb-1 block text-[11px] font-medium"
                          style={{ color: "var(--text-muted)" }}
                        >
                          Bis (Uhrzeit)
                        </label>
                        <CleanTimePicker
                          value={formCustomEnd}
                          onChange={setFormCustomEnd}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Fach & Erinnerung */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    className="mb-1.5 block text-[11.5px] font-medium"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Fach
                  </label>
                  <CleanSelect
                    value={formFach}
                    options={allSubjects.map((s) => ({ value: s, label: s }))}
                    onChange={(selectedFach) => {
                      setFormFach(selectedFach);
                      // Automatisch die passende Stunde dieses Faches am gewählten Tag vorschlagen
                      // (kann anschließend jederzeit wieder manuell geändert werden).
                      if (formEndDatum && formEndDatum > formDatum) return;
                      const targetLower = selectedFach.trim().toLowerCase();
                      if (!targetLower || targetLower === "allgemein") return;

                      const matchesSubject = (slotFach: string) => {
                        const sLower = slotFach.trim().toLowerCase();
                        if (sLower === targetLower) return true;
                        if (
                          (targetLower === "mathe" && sLower === "mathematik") ||
                          (targetLower === "mathematik" && sLower === "mathe")
                        ) {
                          return true;
                        }
                        return false;
                      };

                      const preferRange = IMPORTANT_TYPES.has(formTyp.toLowerCase());
                      const rangeMatch = drawerSlots.find(
                        (o) => o.kind === "range" && matchesSubject(o.fach)
                      );
                      const lessonMatch = drawerSlots.find(
                        (o) => (o.kind === "lesson" || o.kind === "break") && matchesSubject(o.fach)
                      );
                      const suggested = preferRange
                        ? rangeMatch ?? lessonMatch
                        : lessonMatch ?? rangeMatch;
                      if (suggested) {
                        setFormSlotId(suggested.id);
                      }
                    }}
                  />
                </div>
                <div>
                  <label
                    className="mb-1.5 block text-[11.5px] font-medium"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Erinnerung
                  </label>
                  <CleanSelect
                    value={formReminder}
                    options={REMINDER_OPTIONS}
                    onChange={setFormReminder}
                  />
                </div>
              </div>

              {/* Notiz */}
              <div>
                <label
                  htmlFor="termin-note"
                  className="mb-1.5 block text-[11.5px] font-medium"
                  style={{ color: "var(--text-muted)" }}
                >
                  Zusätzliche Notiz (optional)
                </label>
                <textarea
                  id="termin-note"
                  rows={2}
                  lang="de"
                  spellCheck={true}
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  placeholder="Themen, Seiten oder Materialien…"
                  value={formNotiz}
                  onChange={(e) => setFormNotiz(e.target.value)}
                  className="w-full resize-none rounded-lg border px-3 py-2 text-[12.5px] outline-none transition-colors focus:border-[var(--accent)]"
                  style={{
                    background: "var(--bg-subtle)",
                    borderColor: "var(--border)",
                    color: "var(--text-primary)",
                  }}
                />
                {(() => {
                  const check = analyzeGermanText(formNotiz);
                  if (check.suggestions.length === 0) return null;
                  return (
                    <div
                      className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
                      style={{
                        background: "color-mix(in srgb, var(--accent) 8%, transparent)",
                        borderColor: "color-mix(in srgb, var(--accent) 28%, transparent)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <span className="min-w-0 truncate">
                        Korrektur:{" "}
                        <strong style={{ color: "var(--text-primary)" }}>
                          {check.suggestions
                            .slice(0, 3)
                            .map((s) => `${s.original} → ${s.replacement}`)
                            .join(", ")}
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setFormNotiz(check.corrected)}
                        className="shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-opacity hover:opacity-85"
                        style={{
                          background: "var(--accent)",
                          color: "var(--accent-fg, #fff)",
                        }}
                      >
                        Verbessern
                      </button>
                    </div>
                  );
                })()}
              </div>

              {/* Toggles */}
              <div
                className="space-y-2 rounded-xl border p-3"
                style={{
                  background: "var(--bg-app)",
                  borderColor: "var(--border)",
                }}
              >
                <label className="flex cursor-pointer items-center justify-between text-[12.5px]">
                  <span>Als wichtig markieren</span>
                  <input
                    type="checkbox"
                    checked={formWichtig}
                    onChange={(e) => setFormWichtig(e.target.checked)}
                    className="h-4 w-4 accent-[var(--highlight)]"
                  />
                </label>
                <label
                  className="flex cursor-pointer items-center justify-between border-t pt-2 text-[12.5px]"
                  style={{ borderColor: "var(--border)" }}
                >
                  <span>Mit Google Kalender synchronisieren</span>
                  <input
                    type="checkbox"
                    checked={formGoogle}
                    onChange={(e) => setFormGoogle(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
              </div>

              {/* Andere Einträge an diesem Tag */}
              {editingId === null && drawerDayTermine.length > 0 && (
                <div className="pt-1">
                  <div
                    className="mb-1.5 text-[11px] font-semibold tracking-[0.04em] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Bereits am {formatShortDate(formDatum)}
                  </div>
                  <div className="space-y-1">
                    {drawerDayTermine.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => openEditDrawer(t)}
                        className="flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                          background: "var(--bg-subtle)",
                          borderColor: "var(--border)",
                        }}
                      >
                        <span className="truncate font-medium">
                          {t.typ} · {t.titel}
                        </span>
                        <span
                          className="ml-2 shrink-0 text-[11px] tabular-nums"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {t.start || "Tag"}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer Actions */}
              <div
                className="mt-auto flex items-center gap-2 border-t pt-4"
                style={{ borderColor: "var(--border)" }}
              >
                {editingId !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      deleteTermin(editingId);
                      setDrawerOpen(false);
                      showToast("Eintrag gelöscht.");
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-medium transition-colors hover:bg-[var(--warn-soft)]"
                    style={{
                      borderColor: "var(--warn-border)",
                      color: "var(--warn)",
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Löschen
                  </button>
                )}
                <button
                  type="submit"
                  className="ml-auto flex-1 rounded-lg px-4 py-2 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
                  style={{ background: "var(--accent)" }}
                >
                  {editingId !== null ? "Speichern" : "Hinzufügen"}
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}

      {/* Schwebende Vorschau beim Verschieben eines Termins (Pointer-Events Drag & Drop) */}
      {ghostDrag && (
        <div
          className="pointer-events-none fixed z-[90] flex max-w-[240px] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold"
          style={{
            left: ghostDrag.x,
            top: ghostDrag.y,
            background: "var(--bg-surface)",
            borderColor: "var(--accent)",
            color: "var(--accent)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <GripVertical className="h-3 w-3 shrink-0" />
          <span className="truncate">{ghostDrag.termin.titel}</span>
        </div>
      )}
    </div>
  );
}
