import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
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
  addNote: (note: Omit<NoteEntry, "id">) => void;
  addNotesBulk: (entries: NoteEntry[]) => void;
  replaceNotes: (entries: NoteEntry[]) => void;
  updateNote: (note: NoteEntry) => void;
  deleteNote: (id: number) => void;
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
  }, [
    resolvedTheme,
    data.einstellungen.accent_color,
    data.einstellungen.highlight_color,
    data.einstellungen.warn_color,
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
        if (hasPulledDays) {
          // Nur fehlende oder auf Geräten ohne eigene VpMobil-Daten übernehmen
          const hasLocalVp = Boolean(prev.einstellungen.vp_schulnummer?.trim() && prev.einstellungen.vp_pass);
          if (!hasLocalVp) {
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
      addNote,
      addNotesBulk,
      replaceNotes,
      updateNote,
      deleteNote,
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
      addNote,
      addNotesBulk,
      replaceNotes,
      updateNote,
      deleteNote,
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
