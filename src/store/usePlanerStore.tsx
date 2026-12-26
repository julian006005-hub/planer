import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { CloudSyncPayload } from "../lib/cloudSync";
import { createEmptyData } from "../lib/mockData";
import {
  fetchAppInfo,
  loadPlanerData,
  savePlanerData,
} from "../lib/persistence";
import type {
  AppInfo,
  NoteEntry,
  PlanerData,
  PlanerSettings,
  StandardPlanSlot,
  Termin,
  ThemeMode,
} from "../types/planer";

interface ToastMessage {
  id: number;
  text: string;
  tone: "accent" | "success" | "warn";
}

interface PlanerContextValue {
  data: PlanerData;
  hydrated: boolean;
  isPreviewData: boolean;
  appInfo: AppInfo | null;
  resolvedTheme: "dark" | "light";
  updateSetting: <K extends keyof PlanerSettings>(
    key: K,
    value: PlanerSettings[K]
  ) => void;
  updateSettings: (partial: Partial<PlanerSettings>) => void;
  addTermin: (termin: Omit<Termin, "id">) => void;
  updateTermin: (termin: Termin) => void;
  deleteTermin: (id: number) => void;
  applyGooglePullResult: (payload: {
    updated: Termin[];
    added: Termin[];
    deletedIds: number[];
    eventIds: Record<string, string>;
    pulledLiveDays?: Record<string, StandardPlanSlot[]>;
  }) => void;
  attachGoogleEventIds: (eventIds: Record<string, string>) => void;
  applyCloudSnapshot: (payload: CloudSyncPayload, sourceDevice?: string) => void;
  addNote: (note: Omit<NoteEntry, "id">) => void;
  addNotesBulk: (entries: NoteEntry[]) => void;
  replaceNotes: (entries: NoteEntry[]) => void;
  updateNote: (note: NoteEntry) => void;
  deleteNote: (id: number) => void;
  addCustomSubject: (name: string) => void;
  deleteSubject: (fach: string, hideInCevex: boolean) => void;
  resetDemoData: () => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: ToastMessage["tone"]) => void;
}

const PlanerContext = createContext<PlanerContextValue | null>(null);

function resolveSystemTheme(): "dark" | "light" {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function getEffectiveTheme(mode: ThemeMode): "dark" | "light" {
  if (mode === "System") return resolveSystemTheme();
  return mode === "Light" ? "light" : "dark";
}

export function PlanerProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<PlanerData>(() => createEmptyData());
  const [isPreviewData, setIsPreviewData] = useState(true);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [systemTheme, setSystemTheme] = useState<"dark" | "light">(() =>
    resolveSystemTheme()
  );
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const [loaded, info] = await Promise.all([
        loadPlanerData(),
        fetchAppInfo(),
      ]);
      if (!active) return;
      if (info) setAppInfo(info);
      if (loaded && loaded.einstellungen) {
        setData(loaded);
        setIsPreviewData(false);
      }
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    void savePlanerData(data);
  }, [data, hydrated]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = (e: MediaQueryListEvent) =>
      setSystemTheme(e.matches ? "dark" : "light");
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, []);

  const resolvedTheme =
    data.einstellungen.theme_mode === "System"
      ? systemTheme
      : getEffectiveTheme(data.einstellungen.theme_mode);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.style.setProperty("--accent", data.einstellungen.accent_color);
    root.style.setProperty("--highlight", data.einstellungen.highlight_color);
    root.style.setProperty("--warn", data.einstellungen.warn_color);
    root.dataset.barStyle = data.einstellungen.bar_style ?? "solid";
    root.dataset.barAnim = data.einstellungen.bar_animation ? "on" : "off";
    root.dataset.glow = data.einstellungen.accent_glow ? "on" : "off";
    root.dataset.accentStrip = data.einstellungen.card_accent_strip ? "on" : "off";
    root.dataset.avgGrad = data.einstellungen.avg_gradient_text ? "on" : "off";
    root.dataset.avgRing = data.einstellungen.avg_ring ? "on" : "off";
    root.dataset.hoverLift = data.einstellungen.card_hover_lift ? "on" : "off";
    root.dataset.livePulse = data.einstellungen.live_pulse_dot ? "on" : "off";
  }, [
    resolvedTheme,
    data.einstellungen.accent_color,
    data.einstellungen.highlight_color,
    data.einstellungen.warn_color,
    data.einstellungen.bar_style,
    data.einstellungen.bar_animation,
    data.einstellungen.accent_glow,
    data.einstellungen.card_accent_strip,
    data.einstellungen.avg_gradient_text,
    data.einstellungen.avg_ring,
    data.einstellungen.card_hover_lift,
    data.einstellungen.live_pulse_dot,
  ]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback(
    (text: string, tone: ToastMessage["tone"] = "accent") => {
      setToast({ id: Date.now(), text, tone });
    },
    []
  );

  const updateSetting = useCallback(
    <K extends keyof PlanerSettings>(key: K, value: PlanerSettings[K]) => {
      setData((prev) => ({
        ...prev,
        einstellungen: {
          ...prev.einstellungen,
          [key]: value,
        },
      }));
    },
    []
  );

  const updateSettings = useCallback((partial: Partial<PlanerSettings>) => {
    setData((prev) => ({
      ...prev,
      einstellungen: {
        ...prev.einstellungen,
        ...partial,
      },
    }));
  }, []);

  const addTermin = useCallback((termin: Omit<Termin, "id">) => {
    setData((prev) => ({
      ...prev,
      termine: [...prev.termine, { ...termin, id: Date.now() }],
    }));
  }, []);

  const updateTermin = useCallback((termin: Termin) => {
    setData((prev) => ({
      ...prev,
      termine: prev.termine.map((t) => (t.id === termin.id ? termin : t)),
    }));
  }, []);

  const deleteTermin = useCallback((id: number) => {
    setData((prev) => ({
      ...prev,
      termine: prev.termine.filter((t) => t.id !== id),
    }));
  }, []);

  const attachGoogleEventIds = useCallback(
    (eventIds: Record<string, string>) => {
      if (!eventIds || Object.keys(eventIds).length === 0) return;
      setData((prev) => {
        let changed = false;
        const nextTermine = prev.termine.map((t) => {
          const mapped = eventIds[String(t.id)];
          if (mapped && t.google_event_id !== mapped) {
            changed = true;
            return { ...t, google_event_id: mapped };
          }
          return t;
        });
        return changed ? { ...prev, termine: nextTermine } : prev;
      });
    },
    []
  );

  const applyGooglePullResult = useCallback(
    (payload: {
      updated: Termin[];
      added: Termin[];
      deletedIds: number[];
      eventIds: Record<string, string>;
      pulledLiveDays?: Record<string, StandardPlanSlot[]>;
    }) => {
      setData((prev) => {
        const deletedSet = new Set(payload.deletedIds);
        const updatedMap = new Map(payload.updated.map((t) => [t.id, t]));
        const hasPulledDays =
          payload.pulledLiveDays && Object.keys(payload.pulledLiveDays).length > 0;
        let changed =
          payload.added.length > 0 ||
          payload.deletedIds.length > 0 ||
          payload.updated.length > 0;

        const nextTermine = prev.termine
          .filter((t) => !deletedSet.has(t.id))
          .map((t) => {
            const upd = updatedMap.get(t.id);
            if (upd) return upd;
            const confirmed = payload.eventIds[String(t.id)];
            if (confirmed && t.google_event_id !== confirmed) {
              changed = true;
              return { ...t, google_event_id: confirmed };
            }
            return t;
          });

        const existingIds = new Set(nextTermine.map((t) => t.id));
        const existingEvIds = new Set(
          nextTermine.map((t) => t.google_event_id).filter(Boolean)
        );
        for (const a of payload.added) {
          if (
            !existingIds.has(a.id) &&
            !(a.google_event_id && existingEvIds.has(a.google_event_id))
          ) {
            nextTermine.push(a);
          }
        }

        let nextEinstellungen = prev.einstellungen;
        if (hasPulledDays && prev.einstellungen.cloud_sync_enabled === false) {
          // Google-Kalender-Stundenplan nur als Notfall-Fallback, wenn Cloud-Sync AUS ist
          // und das Gerät weder eigene VpMobil-Daten noch einen synchronisierten Standard-Plan hat.
          const hasLocalVp = Boolean(prev.einstellungen.vp_schulnummer?.trim() && prev.einstellungen.vp_pass);
          const hasStandardPlan = Object.keys(prev.einstellungen.vp_standard_plan ?? {}).length > 0;
          if (!hasLocalVp && !hasStandardPlan) {
            const mergedLive = {
              ...(prev.einstellungen.vp_live_days ?? {}),
              ...payload.pulledLiveDays,
            };
            const prevSig = JSON.stringify(prev.einstellungen.vp_live_days ?? {});
            const nextSig = JSON.stringify(mergedLive);
            if (prevSig !== nextSig) {
              changed = true;
              nextEinstellungen = {
                ...prev.einstellungen,
                vp_live_days: mergedLive,
              };
            }
          }
        }

        return changed
          ? { ...prev, termine: nextTermine, einstellungen: nextEinstellungen }
          : prev;
      });
    },
    []
  );

  const applyCloudSnapshot = useCallback(
    (payload: CloudSyncPayload, sourceDevice?: string) => {
      setData((prev) => {
        const s = prev.einstellungen;
        const fromWindows = (sourceDevice ?? "").toLowerCase().includes("windows");
        const hasLocalVp = Boolean(s.vp_schulnummer?.trim() && s.vp_pass);
        const remoteHasStd = Object.keys(payload.vp_standard_plan ?? {}).length > 0;
        const remoteHasLive = Object.keys(payload.vp_live_days ?? {}).length > 0;

        // Windows ist Hauptquelle für den Stundenplan – Handy übernimmt ihn auch dann,
        // wenn lokal bereits Zugangsdaten eingetragen wurden.
        const nextStd =
          remoteHasStd && (fromWindows || !hasLocalVp || Object.keys(s.vp_standard_plan ?? {}).length === 0)
            ? payload.vp_standard_plan
            : s.vp_standard_plan;
        const nextLive =
          remoteHasLive && (fromWindows || !hasLocalVp || Object.keys(s.vp_live_days ?? {}).length === 0)
            ? payload.vp_live_days
            : s.vp_live_days;

        const nextNoten =
          (payload.noten?.length ?? 0) > 0 || prev.noten.length === 0
            ? payload.noten ?? prev.noten
            : prev.noten;

        const nextTermine =
          (payload.termine?.length ?? 0) > 0 || prev.termine.length === 0
            ? payload.termine ?? prev.termine
            : prev.termine;

        return {
          ...prev,
          noten: nextNoten,
          termine: nextTermine,
          einstellungen: {
            ...s,
            // Kurs-Filter, Ziele & Design/Schwellen immer synchron übernehmen!
            vp_hidden_courses: Array.isArray(payload.vp_hidden_courses)
              ? payload.vp_hidden_courses
              : s.vp_hidden_courses,
            vp_known_courses:
              Array.isArray(payload.vp_known_courses) && payload.vp_known_courses.length > 0
                ? payload.vp_known_courses
                : s.vp_known_courses,
            vp_standard_plan: nextStd,
            vp_live_days: nextLive,
            vp_schulnummer:
              payload.vp_schulnummer !== undefined && payload.vp_schulnummer !== ""
                ? payload.vp_schulnummer
                : s.vp_schulnummer,
            vp_user:
              payload.vp_user !== undefined && payload.vp_user !== ""
                ? payload.vp_user
                : s.vp_user,
            vp_klasse:
              payload.vp_klasse !== undefined && payload.vp_klasse !== ""
                ? payload.vp_klasse
                : s.vp_klasse,
            cevex_url:
              payload.cevex_url !== undefined && payload.cevex_url !== ""
                ? payload.cevex_url
                : s.cevex_url,
            cevex_user:
              payload.cevex_user !== undefined && payload.cevex_user !== ""
                ? payload.cevex_user
                : s.cevex_user,
            cevex_auto_sync: payload.cevex_auto_sync ?? s.cevex_auto_sync,
            cevex_sync_time: payload.cevex_sync_time ?? s.cevex_sync_time,
            cevex_sync_on_open: payload.cevex_sync_on_open ?? s.cevex_sync_on_open,
            active_cloud: payload.active_cloud ?? s.active_cloud,
            storage_view_mode: payload.storage_view_mode ?? s.storage_view_mode,
            bundesland:
              payload.bundesland !== undefined && payload.bundesland !== ""
                ? payload.bundesland
                : s.bundesland,
            cached_holidays:
              payload.cached_holidays && payload.cached_holidays.length > 0
                ? payload.cached_holidays
                : s.cached_holidays,
            theme_mode: payload.theme_mode ?? s.theme_mode,
            accent_color: payload.accent_color ?? s.accent_color,
            highlight_color: payload.highlight_color ?? s.highlight_color,
            warn_color: payload.warn_color ?? s.warn_color,
            warn_tage_arbeit: payload.warn_tage_arbeit ?? s.warn_tage_arbeit,
            warn_notenpunkte: payload.warn_notenpunkte ?? s.warn_notenpunkte,
            dashboard_focus: payload.dashboard_focus ?? s.dashboard_focus,
            dashboard_widgets:
              Array.isArray(payload.dashboard_widgets) && payload.dashboard_widgets.length > 0
                ? payload.dashboard_widgets
                : s.dashboard_widgets,
            subject_targets:
              payload.subject_targets && typeof payload.subject_targets === "object"
                ? payload.subject_targets
                : s.subject_targets,
            custom_subjects: Array.isArray(payload.custom_subjects)
              ? payload.custom_subjects
              : s.custom_subjects,
            cevex_hidden_subjects: Array.isArray(payload.cevex_hidden_subjects)
              ? payload.cevex_hidden_subjects
              : s.cevex_hidden_subjects,
            google_colors:
              payload.google_colors && typeof payload.google_colors === "object"
                ? payload.google_colors
                : s.google_colors,
            bar_style: payload.bar_style ?? s.bar_style,
            bar_animation: payload.bar_animation ?? s.bar_animation,
            accent_glow: payload.accent_glow ?? s.accent_glow,
            card_accent_strip: payload.card_accent_strip ?? s.card_accent_strip,
            avg_gradient_text: payload.avg_gradient_text ?? s.avg_gradient_text,
            avg_ring: payload.avg_ring ?? s.avg_ring,
            card_hover_lift: payload.card_hover_lift ?? s.card_hover_lift,
            live_pulse_dot: payload.live_pulse_dot ?? s.live_pulse_dot,
            // Lokale Passwörter & gerätespezifische Werte bleiben strikt unangetastet!
            vp_pass: s.vp_pass,
            cevex_pass: s.cevex_pass,
            cloud_folder_stacks: s.cloud_folder_stacks,
            last_cevex_sync_date: s.last_cevex_sync_date,
            last_vp_sync_date: s.last_vp_sync_date,
          },
        };
      });
      setIsPreviewData(false);
    },
    []
  );

  const addNote = useCallback((note: Omit<NoteEntry, "id">) => {
    setData((prev) => ({
      ...prev,
      noten: [...prev.noten, { ...note, id: Date.now() }],
    }));
  }, []);

  const addNotesBulk = useCallback((entries: NoteEntry[]) => {
    if (entries.length === 0) return;
    setData((prev) => ({
      ...prev,
      noten: [...prev.noten, ...entries],
    }));
  }, []);

  const replaceNotes = useCallback((entries: NoteEntry[]) => {
    setData((prev) => ({
      ...prev,
      noten: entries,
    }));
    setIsPreviewData(false);
  }, []);

  const updateNote = useCallback((note: NoteEntry) => {
    setData((prev) => ({
      ...prev,
      noten: prev.noten.map((n) => (n.id === note.id ? note : n)),
    }));
  }, []);

  const deleteNote = useCallback((id: number) => {
    setData((prev) => ({
      ...prev,
      noten: prev.noten.filter((n) => n.id !== id),
    }));
  }, []);

  const addCustomSubject = useCallback((name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setData((prev) => {
      const existing = prev.einstellungen.custom_subjects ?? [];
      if (existing.some((s) => s.toLowerCase() === clean.toLowerCase())) {
        return prev;
      }
      // Falls das Fach früher einmal bei Cevex ausgeblendet wurde, jetzt wieder freigeben
      const hidden = (prev.einstellungen.cevex_hidden_subjects ?? []).filter(
        (h) => h.toLowerCase() !== clean.toLowerCase()
      );
      return {
        ...prev,
        einstellungen: {
          ...prev.einstellungen,
          custom_subjects: [...existing, clean],
          cevex_hidden_subjects: hidden,
        },
      };
    });
    setIsPreviewData(false);
  }, []);

  const deleteSubject = useCallback((fach: string, hideInCevex: boolean) => {
    const targetLower = fach.trim().toLowerCase();
    setData((prev) => {
      const nextNoten = prev.noten.filter(
        (n) => n.fach.trim().toLowerCase() !== targetLower
      );
      const nextCustom = (prev.einstellungen.custom_subjects ?? []).filter(
        (c) => c.trim().toLowerCase() !== targetLower
      );
      const nextTargets = { ...(prev.einstellungen.subject_targets ?? {}) };
      for (const k of Object.keys(nextTargets)) {
        if (k.trim().toLowerCase() === targetLower) {
          delete nextTargets[k];
        }
      }
      const prevHidden = prev.einstellungen.cevex_hidden_subjects ?? [];
      const nextHidden =
        hideInCevex && !prevHidden.some((h) => h.trim().toLowerCase() === targetLower)
          ? [...prevHidden, fach.trim()]
          : prevHidden;

      return {
        ...prev,
        noten: nextNoten,
        einstellungen: {
          ...prev.einstellungen,
          custom_subjects: nextCustom,
          subject_targets: nextTargets,
          cevex_hidden_subjects: nextHidden,
        },
      };
    });
    setIsPreviewData(false);
  }, []);

  const resetDemoData = useCallback(() => {
    setData(createEmptyData());
    setIsPreviewData(false);
    showToast("Alle lokalen Daten zurückgesetzt.", "accent");
  }, [showToast]);

  const value = useMemo<PlanerContextValue>(
    () => ({
      data,
      hydrated,
      isPreviewData,
      appInfo,
      resolvedTheme,
      updateSetting,
      updateSettings,
      addTermin,
      updateTermin,
      deleteTermin,
      applyGooglePullResult,
      attachGoogleEventIds,
      applyCloudSnapshot,
      addNote,
      addNotesBulk,
      replaceNotes,
      updateNote,
      deleteNote,
      addCustomSubject,
      deleteSubject,
      resetDemoData,
      toast,
      showToast,
    }),
    [
      data,
      hydrated,
      isPreviewData,
      appInfo,
      resolvedTheme,
      updateSetting,
      updateSettings,
      addTermin,
      updateTermin,
      deleteTermin,
      applyGooglePullResult,
      attachGoogleEventIds,
      applyCloudSnapshot,
      addNote,
      addNotesBulk,
      replaceNotes,
      updateNote,
      deleteNote,
      addCustomSubject,
      deleteSubject,
      resetDemoData,
      toast,
      showToast,
    ]
  );

  return (
    <PlanerContext.Provider value={value}>{children}</PlanerContext.Provider>
  );
}

export function usePlaner() {
  const ctx = useContext(PlanerContext);
  if (!ctx) {
    throw new Error("usePlaner muss innerhalb von PlanerProvider genutzt werden.");
  }
  return ctx;
}
