import { useEffect, useMemo, useRef, useState } from "react";
import { CancellationBanner } from "./components/CancellationBanner";
import { PullToRefresh } from "./components/PullToRefresh";
import { Sidebar } from "./components/Sidebar";
import { Toast } from "./components/Toast";
import { UpdateBanner } from "./components/UpdateBanner";
import { runTopBackHandler } from "./lib/backStack";
import {
  buildCloudSyncSignature,
  getLastCloudSyncTs,
  hasAnyMeaningfulData,
  loadCloudSyncStatus,
  normalizeCloudSignature,
  pullCloudSnapshot,
  pushCloudSnapshot,
  saveCloudSyncStatus,
  setLastCloudSyncTs,
} from "./lib/cloudSync";
import { isGoogleConnected, pullGoogleCalendarNow, syncGoogleCalendarNow } from "./lib/googleCalendar";
import { sendNativeNotification } from "./lib/notifications";
import { isTauriRuntime } from "./lib/persistence";
import { checkForAppUpdate, type UpdateCheckResult } from "./lib/updater";
import { syncVpMobilReferenceWeek } from "./lib/liveSync";
import {
  detectCancellationNotice,
  mergeLiveWithStandardCancellations,
  toIsoDate,
  toPlanWeekdayKey,
  type CancellationSummary,
} from "./lib/schedule";
import { findHolidayForDate } from "./lib/holidays";
import { computeDashboardMetrics, daysUntil } from "./lib/scoring";
import { DashboardPage } from "./pages/DashboardPage";
import { NotenPage } from "./pages/NotenPage";
import { PlanerPage } from "./pages/PlanerPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StoragePage } from "./pages/StoragePage";
import { PlanerProvider, usePlaner } from "./store/usePlanerStore";
import type { PageId } from "./types/planer";

declare global {
  interface Window {
    __planerHandleBack?: () => boolean;
  }
}

function AppShell() {
  const [activePage, setActivePage] = useState<PageId>("dashboard");
  const activePageRef = useRef<PageId>("dashboard");
  activePageRef.current = activePage;
  const [jumpSubject, setJumpSubject] = useState<string | null>(null);
  const [jumpTerminId, setJumpTerminId] = useState<number | null>(null);
  const [jumpTerminMode, setJumpTerminMode] = useState<"show" | "edit">("edit");
  const [dismissedNoticeKey, setDismissedNoticeKey] = useState<string | null>(null);
  const [testNotice, setTestNotice] = useState<CancellationSummary | null>(null);
  const [updateNotice, setUpdateNotice] = useState<UpdateCheckResult | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(0);
  const [updateStatusText, setUpdateStatusText] = useState<string | null>(null);
  const updateCheckedRef = useRef(false);
  const pageHistoryRef = useRef<PageId[]>([]);
  const initialPullDoneRef = useRef(false);

  const navigateToPage = (next: PageId) => {
    setActivePage((prev) => {
      if (prev === next) return prev;
      pageHistoryRef.current = [...pageHistoryRef.current.slice(-12), prev];
      return next;
    });
  };

  // Einheitlicher Zurück-Handler für Android (native OnBackPressedCallback) & Browser:
  // 1. Overlays / Drawer / Noten-Detail / Planer-Unteransicht schließen
  // 2. Vorherige Seite aus dem Verlauf (oder Übersicht) öffnen
  // 3. Erst auf der leeren Übersicht darf die App geschlossen werden
  useEffect(() => {
    const handleBack = (): boolean => {
      if (runTopBackHandler()) {
        return true;
      }
      if (pageHistoryRef.current.length > 0) {
        const prevPage = pageHistoryRef.current.pop()!;
        setActivePage(prevPage);
        return true;
      }
      if (activePageRef.current !== "dashboard") {
        setActivePage("dashboard");
        return true;
      }
      return false;
    };

    window.__planerHandleBack = handleBack;
    window.history.replaceState({ planerRoot: true }, "");
    window.history.pushState({ planerGuard: true }, "");

    const onPopState = () => {
      if (handleBack()) {
        window.history.pushState({ planerGuard: true }, "");
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => {
      delete window.__planerHandleBack;
      window.removeEventListener("popstate", onPopState);
    };
  }, []);
  const {
    data,
    hydrated,
    appInfo,
    updateSettings,
    applyGooglePullResult,
    attachGoogleEventIds,
    applyCloudSnapshot,
    showToast,
  } = usePlaner();
  const autoSyncTimerRef = useRef<number | null>(null);
  const vpAutoSyncStartedRef = useRef(false);
  const vpSyncInProgressRef = useRef(false);
  const initializedRef = useRef(false);
  const prevTermineRef = useRef<typeof data.termine | null>(null);
  const prevPlanSigRef = useRef<string>("");
  const lastHorizonRef = useRef<string>("");
  const lastPullTsRef = useRef<number>(0);
  const suppressNextPushRef = useRef<boolean>(false);
  const cloudPullDoneRef = useRef<boolean>(false);
  const cloudPullInFlightRef = useRef<boolean>(false);
  const lastCloudPullTsRef = useRef<number>(0);
  const lastCloudSigRef = useRef<string>("");
  const suppressCloudPushRef = useRef<boolean>(false);
  const cloudPushTimerRef = useRef<number | null>(null);
  const pendingDirtyDatesRef = useRef<Set<string>>(new Set());
  const needsFullSyncRef = useRef(false);
  const latestDataRef = useRef(data);
  latestDataRef.current = data;

  const planSig = useMemo(
    () =>
      JSON.stringify({
        hidden: [...(data.einstellungen.vp_hidden_courses ?? [])].sort(),
        live: data.einstellungen.vp_live_days ?? {},
        std: data.einstellungen.vp_standard_plan ?? {},
        holidays: data.einstellungen.cached_holidays ?? [],
        gcolors: data.einstellungen.google_colors ?? {},
      }),
    [
      data.einstellungen.vp_hidden_courses,
      data.einstellungen.vp_live_days,
      data.einstellungen.vp_standard_plan,
      data.einstellungen.cached_holidays,
      data.einstellungen.google_colors,
    ]
  );

  // Update-Prüfung bei JEDEM App-Start (Windows & Android):
  // Zeigt oben rechts ein Pop-up mit 1-Klick-Install + echte System-Benachrichtigung!
  useEffect(() => {
    if (!hydrated || updateCheckedRef.current) return;
    updateCheckedRef.current = true;
    const timer = window.setTimeout(async () => {
      const res = await checkForAppUpdate(appInfo?.version, appInfo?.platform);
      if (res.available && res.version) {
        setUpdateNotice(res);
        setUpdateDismissed(false);
        setUpdateStatusText(null);
        void sendNativeNotification(
          `planer. · Update v${res.version} verfügbar`,
          res.notes || "Tippe hier, um die neueste Version in der App zu installieren."
        );
      }
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [hydrated, appInfo?.version, appInfo?.platform]);

  // Live-Status aus dem nativen Android-PackageInstaller anzeigen (nie mehr still verschlucken!)
  useEffect(() => {
    window.__planerOnInstallStatus = (code, message) => {
      if (code === "ERROR") {
        setInstallingUpdate(false);
        setUpdateStatusText(message);
        showToast(message, "warn");
      } else if (code === "ABORTED") {
        setInstallingUpdate(false);
        setUpdateStatusText(message);
      } else if (code === "SUCCESS") {
        setInstallingUpdate(false);
        setUpdateStatusText(message);
        showToast(message, "success");
      } else {
        setUpdateStatusText(message);
      }
    };
    return () => {
      delete window.__planerOnInstallStatus;
    };
  }, [showToast]);

  const handleInstallBannerUpdate = async () => {
    if (!updateNotice?.install) return;
    setInstallingUpdate(true);
    setUpdateProgress(0);
    setUpdateStatusText("Wird heruntergeladen…");
    try {
      const outcome = await updateNotice.install((pct) => setUpdateProgress(pct));
      if (updateNotice.isAndroidDownload) {
        setInstallingUpdate(false);
        if (outcome === "PERMISSION_REQUIRED") {
          setUpdateStatusText(
            "Bitte einmalig ‚Aus dieser Quelle installieren‘ erlauben – startet danach automatisch."
          );
          showToast("Einmalige Android-Freigabe nötig.", "warn");
        } else if (outcome === "BROWSER_FALLBACK") {
          setUpdateStatusText("Download wurde im Browser geöffnet.");
        } else {
          setUpdateStatusText("Wird an Android übergeben…");
        }
      }
    } catch (err) {
      setInstallingUpdate(false);
      setUpdateStatusText(String(err));
      showToast(`Update fehlgeschlagen: ${String(err)}`, "warn");
    }
  };

  // Automatische tägliche VpMobil24-Aktualisierung beim App-Start:
  // Stellt sicher, dass Standard-Plan (inkl. MA1, SK1, if1, if2 & 7./8. Stunde) und
  // Live-Ausfälle immer aktuell sind, ohne dass man erst manuell klicken muss.
  useEffect(() => {
    if (!hydrated || vpAutoSyncStartedRef.current) return;
    const s = data.einstellungen;
    const sn = s.vp_schulnummer?.trim();
    const kl = s.vp_klasse?.trim();
    const pw = s.vp_pass;
    const usr = s.vp_user || "schueler";
    if (!sn || !kl || !pw) return;

    const VP_SYNC_KEY = "planer_last_vpmobil_sync_v2";
    const todayIso = toIsoDate(new Date());
    const hasMissingIf =
      !(s.vp_known_courses ?? []).some((c) => c.toLowerCase().startsWith("if")) &&
      Object.values(s.vp_live_days ?? {}).some((slots) =>
        slots.some((sl) => (sl.info ?? "").toLowerCase().includes("if"))
      );
    if (window.localStorage.getItem(VP_SYNC_KEY) === todayIso && !hasMissingIf) {
      return;
    }

    vpAutoSyncStartedRef.current = true;
    vpSyncInProgressRef.current = true;
    (async () => {
      try {
        const res = await syncVpMobilReferenceWeek(
          sn,
          usr,
          pw,
          kl,
          s.vp_hidden_courses ?? []
        );
        if (!res.ok) return;

        window.localStorage.setItem(VP_SYNC_KEY, todayIso);
        const patch: Partial<typeof s> = {};
        if (res.knownCourses && res.knownCourses.length > 0) {
          patch.vp_known_courses = res.knownCourses;
        }
        if (res.standardPlan && Object.keys(res.standardPlan).length > 0) {
          patch.vp_standard_plan = res.standardPlan;
        }
        if (res.liveDays && Object.keys(res.liveDays).length > 0) {
          patch.vp_live_days = {
            ...(latestDataRef.current.einstellungen.vp_live_days ?? {}),
            ...res.liveDays,
          };
        }
        // EIN atomarer State-Update statt 3 separater Re-Renders!
        if (Object.keys(patch).length > 0) {
          updateSettings(patch);
        }
        showToast("Stundenplan automatisch aktualisiert.", "success");
      } finally {
        vpSyncInProgressRef.current = false;
      }
    })();
  }, [hydrated, data.einstellungen, updateSettings, showToast]);

  // 2-Wege-Pull aus Google Kalender (IMMER ZUERST beim Start, sofort nach Google-Login,
  // bei Fenster-Fokus / App-Resume & alle 60 Sek. im Hintergrund!)
  useEffect(() => {
    if (!hydrated) return;

    const runPull = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastPullTsRef.current < 25_000) return;
      const connected = await isGoogleConnected();
      if (!connected) {
        initialPullDoneRef.current = true;
        return;
      }
      lastPullTsRef.current = now;

      const res = await pullGoogleCalendarNow(latestDataRef.current.termine);
      initialPullDoneRef.current = true;
      if (!res.ok) return;

      const totalChanges =
        res.updatedTermine.length +
        res.addedTermine.length +
        res.deletedIds.length;
      const useDriveSchedule =
        latestDataRef.current.einstellungen.cloud_sync_enabled !== false;
      const hasPulledSchedule =
        !useDriveSchedule &&
        res.pulledLiveDays &&
        Object.keys(res.pulledLiveDays).length > 0;
      const hasNewIds = Object.entries(res.confirmedEventIds).some(([id, evId]) => {
        const match = latestDataRef.current.termine.find((t) => String(t.id) === id);
        return match && match.google_event_id !== evId;
      });

      if (totalChanges > 0 || hasNewIds || hasPulledSchedule) {
        suppressNextPushRef.current = true;
        applyGooglePullResult({
          updated: res.updatedTermine,
          added: res.addedTermine,
          deletedIds: res.deletedIds,
          eventIds: res.confirmedEventIds,
          pulledLiveDays: useDriveSchedule ? undefined : res.pulledLiveDays,
        });
        if (totalChanges > 0) {
          showToast(res.message, "accent");
        }
      }
    };

    void runPull(true);
    const interval = window.setInterval(() => void runPull(false), 60_000);
    const onFocus = () => void runPull(false);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void runPull(false);
    };
    const onGoogleConnected = () => void runPull(true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("planer:google-connected", onGoogleConnected);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("planer:google-connected", onGoogleConnected);
    };
  }, [hydrated, applyGooglePullResult, showToast]);

  const cloudSig = useMemo(() => buildCloudSyncSignature(data), [data]);
  const cloudSyncEnabled = data.einstellungen.cloud_sync_enabled !== false;

  // Automatischer Geräte-Sync über Google Drive (Windows = Hauptquelle, gegenseitig live!):
  // - Fehlt die Cloud-Datei -> Gerät (bevorzugt Windows) lädt seinen Stand SOFORT hoch!
  // - Handy übernimmt Windows-Stand jederzeit (auch ohne manuelles Ändern).
  // - Macht das Handy eine Änderung -> pushed in 0,6 s -> Windows übernimmt in ≤ 15 s (oder sofort beim Fokus).
  const runCloudPull = useMemo(
    () => async (force = false) => {
      if (latestDataRef.current.einstellungen.cloud_sync_enabled === false) {
        cloudPullDoneRef.current = true;
        return;
      }
      if (cloudPullInFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastCloudPullTsRef.current < 10_000) return;
      const connected = await isGoogleConnected();
      if (!connected) {
        cloudPullDoneRef.current = true;
        return;
      }
      cloudPullInFlightRef.current = true;
      lastCloudPullTsRef.current = now;
      try {

      const device = (appInfo?.platform || "app").toLowerCase();
      const isWindows = device.includes("windows");
      const localHasData = hasAnyMeaningfulData(latestDataRef.current);
      const localTs = getLastCloudSyncTs();
      const localSig = buildCloudSyncSignature(latestDataRef.current);

      const res = await pullCloudSnapshot();
      cloudPullDoneRef.current = true;
      if (!res.ok) {
        saveCloudSyncStatus({
          ...loadCloudSyncStatus(),
          lastError: res.error || "Google-Drive-Sync nicht erreichbar.",
        });
        return;
      }

      // Fall 1: Noch keine Sync-Datei in Google Drive -> lokalen Stand (Windows bevorzugt!) sofort anlegen!
      if (!res.envelope) {
        if (localHasData) {
          const pushRes = await pushCloudSnapshot(latestDataRef.current, device);
          if (pushRes.ok) {
            lastCloudSigRef.current = localSig;
          }
        }
        return;
      }

      const remote = res.envelope;
      const remoteSig = normalizeCloudSignature(remote.payload);
      const remoteIsWindows = (remote.device || "").toLowerCase().includes("windows");

      // Fall 2: Schon exakt identisch -> nur Status aktualisieren!
      if (remoteSig === localSig) {
        lastCloudSigRef.current = localSig;
        if (remote.updatedAt > localTs) {
          setLastCloudSyncTs(remote.updatedAt);
        }
        saveCloudSyncStatus({
          lastSyncedAt: Math.max(remote.updatedAt, localTs, Date.now()),
          lastDevice: remote.device,
          lastError: null,
        });
        return;
      }

      // Fall 3: Windows hat beim allerersten Abgleich Priorität über ältere/unvollständige Handy-Stände!
      if (isWindows && localHasData && localTs === 0 && !remoteIsWindows) {
        const pushRes = await pushCloudSnapshot(latestDataRef.current, device);
        if (pushRes.ok) {
          lastCloudSigRef.current = localSig;
        }
        return;
      }

      // Fall 4: Remote ist neuer, ODER lokales Gerät ist leer, ODER Android hat noch nie Windows-Stand geladen
      const shouldPullRemote =
        !localHasData ||
        remote.updatedAt > localTs ||
        (!isWindows && remoteIsWindows && localTs === 0);

      if (shouldPullRemote) {
        suppressCloudPushRef.current = true;
        suppressNextPushRef.current = true;
        setLastCloudSyncTs(remote.updatedAt);
        applyCloudSnapshot(remote.payload, remote.device);
        lastCloudSigRef.current = remoteSig;
        saveCloudSyncStatus({
          lastSyncedAt: remote.updatedAt,
          lastDevice: remote.device,
          lastError: null,
        });
        if (localTs > 0 && remote.device !== device) {
          showToast("Filter, Plan & Ziele synchronisiert.", "accent");
        }
        return;
      }

      // Fall 5: Lokaler Stand ist neuer / maßgeblich (z. B. Windows hat Änderungen, die noch nicht in der Cloud sind)
      if (localHasData && (remote.updatedAt < localTs || (isWindows && remoteIsWindows))) {
        const pushRes = await pushCloudSnapshot(latestDataRef.current, device);
        if (pushRes.ok) {
          lastCloudSigRef.current = localSig;
        }
      }
      } finally {
        cloudPullInFlightRef.current = false;
      }
    },
    [applyCloudSnapshot, appInfo?.platform, showToast]
  );

  useEffect(() => {
    if (!hydrated || !cloudSyncEnabled) return;

    void runCloudPull(true);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void runCloudPull(false);
      }
    }, 15_000);
    const onFocus = () => void runCloudPull(true);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void runCloudPull(true);
    };
    const onGoogleConnected = () => void runCloudPull(true);
    const onManualCloudSync = () => {
      void (async () => {
        const connected = await isGoogleConnected();
        if (!connected) {
          showToast("Bitte zuerst mit Google anmelden.", "warn");
          return;
        }
        const device = (appInfo?.platform || "app").toLowerCase();
        const isWindows = device.includes("windows");
        // Auf Windows zuerst den eigenen Stand hochdrücken, wenn er maßgeblich ist;
        // auf Android erst frisch ziehen (Windows-Priorität!).
        if (isWindows && hasAnyMeaningfulData(latestDataRef.current)) {
          const pushRes = await pushCloudSnapshot(latestDataRef.current, device);
          if (pushRes.ok) {
            lastCloudSigRef.current = buildCloudSyncSignature(latestDataRef.current);
            showToast("Windows-Stand für Handy hochgeladen.", "success");
          } else {
            showToast(pushRes.error || "Geräte-Sync fehlgeschlagen.", "warn");
          }
          return;
        }
        await runCloudPull(true);
        const st = loadCloudSyncStatus();
        if (st.lastError) {
          showToast(st.lastError, "warn");
        } else {
          showToast("Mit Windows/Google abgeglichen.", "success");
        }
      })();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("planer:google-connected", onGoogleConnected);
    window.addEventListener("planer:cloud-sync-now", onManualCloudSync);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("planer:google-connected", onGoogleConnected);
      window.removeEventListener("planer:cloud-sync-now", onManualCloudSync);
    };
  }, [hydrated, cloudSyncEnabled, runCloudPull, appInfo?.platform, showToast]);

  // Änderungen an Filtern, Zielen, Design, Plan, Noten oder Terminen nach 0,6 s live in Google Drive sichern
  useEffect(() => {
    if (!hydrated || !cloudSyncEnabled) return;

    if (suppressCloudPushRef.current) {
      suppressCloudPushRef.current = false;
      lastCloudSigRef.current = cloudSig;
      return;
    }

    if (!cloudPullDoneRef.current) {
      return;
    }

    if (!lastCloudSigRef.current) {
      lastCloudSigRef.current = cloudSig;
      return;
    }

    if (cloudSig === lastCloudSigRef.current) return;

    if (cloudPushTimerRef.current) {
      window.clearTimeout(cloudPushTimerRef.current);
    }
    cloudPushTimerRef.current = window.setTimeout(async () => {
      const connected = await isGoogleConnected();
      if (!connected) return;
      const device = (appInfo?.platform || "app").toLowerCase();
      const pushRes = await pushCloudSnapshot(latestDataRef.current, device);
      if (pushRes.ok) {
        lastCloudSigRef.current = buildCloudSyncSignature(latestDataRef.current);
      }
    }, 600);

    return () => {
      if (cloudPushTimerRef.current) {
        window.clearTimeout(cloudPushTimerRef.current);
      }
    };
  }, [hydrated, cloudSyncEnabled, cloudSig, appInfo?.platform]);

  // Intelligenter, nicht-destruktiver Google Kalender Sync:
  // - Wartet auf `hydrated`, damit NIE zweimal oder mit Demo-Daten synchronisiert wird!
  // - Beim App-Start: voller Sync NUR, wenn sich Plan/Filter/Ferien/Horizont seit dem letzten Sync geändert haben.
  // - Bei Termin-Änderung: NUR die geänderten Tage (plus ggf. neu hinzugekommener Horizont) werden blitzschnell
  //   über `onlyDates` aktualisiert – alle übrigen Tage bleiben komplett unberührt!
  useEffect(() => {
    if (!hydrated) return;

    const STORAGE_SIG_KEY = "planer_last_gcal_plan_sig_v4";
    const STORAGE_HORIZON_KEY = "planer_last_gcal_horizon_v4";

    const today = new Date();
    const minHorizonDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
    let currentHorizonIso = toIsoDate(minHorizonDate);
    for (const t of data.termine) {
      if (t.datum && t.datum > currentHorizonIso) currentHorizonIso = t.datum;
      if (t.endDatum && t.endDatum > currentHorizonIso) currentHorizonIso = t.endDatum;
    }

    const expandDates = (t: (typeof data.termine)[number]): string[] => {
      const out: string[] = [t.datum];
      if (t.endDatum && t.endDatum > t.datum) {
        const d = new Date(`${t.datum}T12:00:00`);
        const end = new Date(`${t.endDatum}T12:00:00`);
        let guard = 0;
        while (d <= end && guard < 90) {
          out.push(toIsoDate(d));
          d.setDate(d.getDate() + 1);
          guard += 1;
        }
      }
      return out;
    };

    const expandRange = (fromIso: string, toIso: string): string[] => {
      const out: string[] = [];
      const d = new Date(`${fromIso}T12:00:00`);
      const end = new Date(`${toIso}T12:00:00`);
      let guard = 0;
      while (d <= end && guard < 180) {
        out.push(toIsoDate(d));
        d.setDate(d.getDate() + 1);
        guard += 1;
      }
      return out;
    };

    // Echo-Schutz: Wenn dieses State-Update aus Google Pull oder Event-ID-Speicherung kam -> NICHT zurück pushen!
    if (suppressNextPushRef.current) {
      suppressNextPushRef.current = false;
      prevPlanSigRef.current = planSig;
      prevTermineRef.current = data.termine;
      return;
    }

    const fullSig = `${toIsoDate(today)}|${planSig}`;

    if (!initializedRef.current) {
      initializedRef.current = true;
      prevPlanSigRef.current = planSig;
      prevTermineRef.current = data.termine;

      const savedSig = window.localStorage.getItem(STORAGE_SIG_KEY);
      const savedHorizon = window.localStorage.getItem(STORAGE_HORIZON_KEY) ?? "";
      lastHorizonRef.current = savedHorizon || currentHorizonIso;

      // Beim App-Start nur dann voll synchronisieren, wenn wirklich etwas neu ist
      if (savedSig === fullSig && savedHorizon >= currentHorizonIso) {
        return;
      }
      needsFullSyncRef.current = true;
    } else {
      const planChanged = prevPlanSigRef.current !== planSig;
      const prevTermine = prevTermineRef.current ?? [];
      prevPlanSigRef.current = planSig;
      prevTermineRef.current = data.termine;

      if (planChanged) {
        needsFullSyncRef.current = true;
        pendingDirtyDatesRef.current.clear();
      } else {
        const stripMeta = (t: (typeof data.termine)[number]) => {
          const { google_event_id: _ignored, ...rest } = t;
          return JSON.stringify(rest);
        };
        const prevMap = new Map(prevTermine.map((t) => [t.id, stripMeta(t)]));
        const currMap = new Map(data.termine.map((t) => [t.id, stripMeta(t)]));
        let foundAny = false;

        for (const t of data.termine) {
          if (prevMap.get(t.id) !== currMap.get(t.id)) {
            foundAny = true;
            for (const iso of expandDates(t)) pendingDirtyDatesRef.current.add(iso);
          }
        }
        for (const t of prevTermine) {
          if (!currMap.has(t.id) || currMap.get(t.id) !== prevMap.get(t.id)) {
            foundAny = true;
            for (const iso of expandDates(t)) pendingDirtyDatesRef.current.add(iso);
          }
        }

        if (!foundAny) return;

        // Falls der neue Termin weiter in der Zukunft liegt als bisher vorgeplant,
        // nur die neu hinzugekommenen Tage ergänzen – bestehende Tage bleiben in Ruhe!
        if (lastHorizonRef.current && currentHorizonIso > lastHorizonRef.current) {
          const nextDay = new Date(`${lastHorizonRef.current}T12:00:00`);
          nextDay.setDate(nextDay.getDate() + 1);
          for (const iso of expandRange(toIsoDate(nextDay), currentHorizonIso)) {
            pendingDirtyDatesRef.current.add(iso);
          }
        }
      }
    }

    const schedulePush = (delayMs: number) => {
      if (autoSyncTimerRef.current) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
      autoSyncTimerRef.current = window.setTimeout(async () => {
        // Beim Start IMMER auf VpMobil & ersten Google-PULL warten (damit ein leeres Handy
        // niemals die Termine/den Stundenplan vom PC im Google Kalender überschreibt!)
        if (vpSyncInProgressRef.current || !initialPullDoneRef.current) {
          schedulePush(1000);
          return;
        }

        const connected = await isGoogleConnected();
        if (!connected) return;

        const doFull = needsFullSyncRef.current;
        const dirtyList = doFull ? undefined : Array.from(pendingDirtyDatesRef.current);
        if (!doFull && (!dirtyList || dirtyList.length === 0)) return;

        needsFullSyncRef.current = false;
        pendingDirtyDatesRef.current.clear();

        const snapshot = latestDataRef.current;
        const res = await syncGoogleCalendarNow(snapshot, dirtyList);
        if (res.ok) {
          if (res.eventIdMap && Object.keys(res.eventIdMap).length > 0) {
            suppressNextPushRef.current = true;
            attachGoogleEventIds(res.eventIdMap);
          }
          const nextHorizon =
            lastHorizonRef.current && lastHorizonRef.current > currentHorizonIso
              ? lastHorizonRef.current
              : res.untilDate || currentHorizonIso;
          lastHorizonRef.current = nextHorizon;
          window.localStorage.setItem(STORAGE_SIG_KEY, fullSig);
          window.localStorage.setItem(STORAGE_HORIZON_KEY, nextHorizon);

          const totalOps =
            (res.createdCount ?? 0) +
            (res.updatedCount ?? 0) +
            (res.deletedCount ?? 0);
          if (totalOps > 0) {
            showToast(
              dirtyList
                ? `Nur ${dirtyList.length} Tag${dirtyList.length === 1 ? "" : "e"} in Google Kalender aktualisiert.`
                : "Google Kalender synchronisiert.",
              "success"
            );
          }
        }
      }, delayMs);
    };

    schedulePush(1200);

    return () => {
      if (autoSyncTimerRef.current) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, [hydrated, planSig, data.termine, attachGoogleEventIds, showToast]);

  const warningCount = useMemo(() => {
    const tomorrowCount = data.termine.filter((t) => daysUntil(t.datum) === 1).length;
    const dayAfterCount =
      tomorrowCount === 0
        ? data.termine.filter((t) => daysUntil(t.datum) === 2).length
        : 0;
    const gradeCount = computeDashboardMetrics(
      data.termine,
      data.noten,
      data.einstellungen.warn_tage_arbeit,
      data.einstellungen.warn_notenpunkte
    ).warnings.filter((w) => w.kind === "grade").length;
    return tomorrowCount + dayAfterCount + gradeCount;
  }, [
    data.termine,
    data.noten,
    data.einstellungen.warn_tage_arbeit,
    data.einstellungen.warn_notenpunkte,
  ]);

  // Automatische Ausfall-Erkennung für heute und morgen (inkl. Vergleich gegen Standard-Plan, Ferien überspringen)
  const autoCancellationNotice = useMemo<CancellationSummary | null>(() => {
    const liveDays = data.einstellungen.vp_live_days;
    if (!liveDays) return null;
    const hidden = data.einstellungen.vp_hidden_courses;
    const stdPlan = data.einstellungen.vp_standard_plan;
    const holidays = data.einstellungen.cached_holidays;

    const checks: { offset: number; label: string }[] = [
      { offset: 0, label: "Heute" },
      { offset: 1, label: "Morgen" },
    ];
    for (const c of checks) {
      const d = new Date();
      d.setDate(d.getDate() + c.offset);
      const iso = toIsoDate(d);
      if (findHolidayForDate(iso, holidays)) continue;
      const liveSlots = liveDays[iso];
      if (!liveSlots || liveSlots.length === 0) continue;
      const stdSlots = stdPlan[toPlanWeekdayKey(d)] ?? [];
      const merged = mergeLiveWithStandardCancellations(liveSlots, stdSlots, hidden);
      const hit = detectCancellationNotice(merged, hidden, iso, c.label);
      if (hit) return hit;
    }
    return null;
  }, [
    data.einstellungen.vp_live_days,
    data.einstellungen.vp_hidden_courses,
    data.einstellungen.vp_standard_plan,
    data.einstellungen.cached_holidays,
  ]);

  // Native System-Benachrichtigungen (Windows Toasts & Android Notifications)
  // für Ausfall, anstehende Klausuren/Tests/Erinnerungen und Unterkurs-Warnungen (max. 1×/Tag pro Meldung).
  useEffect(() => {
    if (!hydrated) return;
    const todayIso = toIsoDate(new Date());

    const timer = window.setTimeout(() => {
      // 1. Ausfall / Länger schlafen / Früher Schluss / Selbstaufgaben
      if (autoCancellationNotice) {
        void sendNativeNotification(
          `planer. · ${autoCancellationNotice.headline}`,
          autoCancellationNotice.detail,
          `cancel_${todayIso}_${autoCancellationNotice.dateIso}_${autoCancellationNotice.headline}`
        );
      }

      // 2. Anstehende Klausuren, Tests, Abgaben & Erinnerungen (heute, morgen oder innerhalb Warnschwelle)
      const warnDays = Math.max(1, data.einstellungen.warn_tage_arbeit || 7);
      for (const t of data.termine) {
        const diff = daysUntil(t.datum);
        if (diff === null || diff < 0 || diff > warnDays) continue;
        const important =
          t.wichtig ||
          ["klausur", "klassenarbeit", "test", "abgabe", "referat", "erinnerung"].includes(
            t.typ.toLowerCase()
          );
        if (!important && diff > 1) continue;
        const when = diff === 0 ? "Heute" : diff === 1 ? "Morgen" : `In ${diff} Tagen`;
        const fachPart = t.fach && t.fach !== "Allgemein" ? `${t.fach}: ` : "";
        const timePart = t.start ? ` (${t.start}${t.ende ? `–${t.ende}` : ""})` : "";
        void sendNativeNotification(
          `${when} · ${t.typ}`,
          `${fachPart}${t.titel}${timePart}`,
          `termin_${todayIso}_${t.id}_${diff}`
        );
      }

      // 3. Unterkurs-Warnungen (wenn ein Fach unter warn_notenpunkte fällt)
      const gradeWarns = computeDashboardMetrics(
        data.termine,
        data.noten,
        warnDays,
        data.einstellungen.warn_notenpunkte
      ).warnings.filter((w) => w.kind === "grade");
      for (const w of gradeWarns) {
        void sendNativeNotification(
          `Achtung · ${w.title}`,
          w.detail,
          `grade_${todayIso}_${w.id}`
        );
      }
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [
    hydrated,
    autoCancellationNotice,
    data.termine,
    data.noten,
    data.einstellungen.warn_tage_arbeit,
    data.einstellungen.warn_notenpunkte,
  ]);

  // Test-Event aus den Einstellungen (zeigt Pop-up & echte System-Benachrichtigung!)
  useEffect(() => {
    const onTest = () => {
      setTestNotice({
        dateIso: "test",
        dayLabel: "Heute",
        headline: "Heute länger schlafen",
        detail: "1., 2. Stunde Mathe entfällt – erste Stunde erst um 09:55 Uhr.",
      });
      void sendNativeNotification(
        "planer. · Heute länger schlafen",
        "1., 2. Stunde Mathe entfällt – erste Stunde erst um 09:55 Uhr."
      );
    };
    window.addEventListener("planer:test-cancellation", onTest);
    return () => window.removeEventListener("planer:test-cancellation", onTest);
  }, []);

  const activeNotice =
    testNotice ??
    (autoCancellationNotice &&
    `${autoCancellationNotice.dateIso}-${autoCancellationNotice.headline}` !==
      dismissedNoticeKey
      ? autoCancellationNotice
      : null);

  const handleDismissNotice = () => {
    if (testNotice) {
      setTestNotice(null);
    } else if (autoCancellationNotice) {
      setDismissedNoticeKey(
        `${autoCancellationNotice.dateIso}-${autoCancellationNotice.headline}`
      );
    }
  };

  const handleOpenSubject = (fach: string) => {
    setJumpSubject(fach);
    navigateToPage("noten");
  };

  const handleOpenTermin = (terminId: number) => {
    setJumpTerminMode("edit");
    setJumpTerminId(terminId);
    navigateToPage("planer");
  };

  const handleShowTerminInCalendar = (terminId: number) => {
    setJumpTerminMode("show");
    setJumpTerminId(terminId);
    navigateToPage("planer");
  };

  const isAndroidApp =
    isTauriRuntime() && /android/i.test(navigator.userAgent);

  useEffect(() => {
    if (isAndroidApp) {
      document.documentElement.dataset.platform = "android";
    } else {
      delete document.documentElement.dataset.platform;
    }
  }, [isAndroidApp]);

  // Pull-to-Refresh (Android): lädt je nach Seite Cevex-Noten, Google Kalender & VpMobil neu!
  const handlePullRefresh = async () => {
    const tasks: Promise<unknown>[] = [];

    window.dispatchEvent(
      new CustomEvent("planer:pull-refresh", {
        detail: {
          page: activePageRef.current,
          register: (p: Promise<unknown>) => {
            tasks.push(p);
          },
        },
      })
    );

    tasks.push(runCloudPull(true));

    tasks.push(
      (async () => {
        const connected = await isGoogleConnected();
        if (!connected) return;
        const res = await pullGoogleCalendarNow(latestDataRef.current.termine);
        if (!res.ok) return;
        const useDriveSchedule =
          latestDataRef.current.einstellungen.cloud_sync_enabled !== false;
        const hasChanges =
          res.updatedTermine.length +
            res.addedTermine.length +
            res.deletedIds.length >
            0 ||
          (!useDriveSchedule &&
            res.pulledLiveDays &&
            Object.keys(res.pulledLiveDays).length > 0);
        if (hasChanges) {
          suppressNextPushRef.current = true;
          applyGooglePullResult({
            updated: res.updatedTermine,
            added: res.addedTermine,
            deletedIds: res.deletedIds,
            eventIds: res.confirmedEventIds,
            pulledLiveDays: useDriveSchedule ? undefined : res.pulledLiveDays,
          });
        }
      })()
    );

    if (activePageRef.current !== "noten") {
      const s = latestDataRef.current.einstellungen;
      const sn = s.vp_schulnummer?.trim();
      const kl = s.vp_klasse?.trim();
      const pw = s.vp_pass;
      if (sn && kl && pw) {
        tasks.push(
          (async () => {
            const res = await syncVpMobilReferenceWeek(
              sn,
              s.vp_user || "schueler",
              pw,
              kl,
              s.vp_hidden_courses ?? []
            );
            if (!res.ok) return;
            const patch: Partial<typeof s> = {};
            if (res.knownCourses?.length) patch.vp_known_courses = res.knownCourses;
            if (res.standardPlan && Object.keys(res.standardPlan).length) {
              patch.vp_standard_plan = res.standardPlan;
            }
            if (res.liveDays && Object.keys(res.liveDays).length) {
              patch.vp_live_days = {
                ...(latestDataRef.current.einstellungen.vp_live_days ?? {}),
                ...res.liveDays,
              };
            }
            if (Object.keys(patch).length > 0) updateSettings(patch);
          })()
        );
      }
    }

    await Promise.allSettled(tasks);
    if (activePageRef.current !== "noten") {
      showToast("Aktualisiert.", "success");
    }
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      <Sidebar
        activePage={activePage}
        onSelect={navigateToPage}
        warningCount={warningCount}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Cleaner Schutzstreifen unter der Android-Statusleiste (Uhrzeit, WLAN, Akku) */}
        <div
          aria-hidden="true"
          className="shrink-0 border-b md:hidden"
          style={{
            background: "var(--bg-app)",
            borderColor: isAndroidApp ? "var(--border)" : "transparent",
            height: "var(--safe-top)",
          }}
        />

        <main
          className={`flex-1 ${
            activePage === "planer" || activePage === "noten"
              ? "overflow-hidden"
              : "overflow-y-auto"
          }`}
          style={{ background: "var(--bg-app)" }}
        >
          <PullToRefresh
            onRefresh={handlePullRefresh}
            className={
              activePage === "planer" || activePage === "noten"
                ? "h-full"
                : "min-h-full"
            }
          >
            {activePage === "dashboard" && (
              <DashboardPage
                onNavigate={navigateToPage}
                onSelectSubject={handleOpenSubject}
                onSelectTermin={handleOpenTermin}
                onShowTerminInCalendar={handleShowTerminInCalendar}
              />
            )}

            {activePage === "planer" && (
              <PlanerPage
                initialTerminId={jumpTerminId}
                initialTerminMode={jumpTerminMode}
                onClearInitialTermin={() => setJumpTerminId(null)}
              />
            )}

            {activePage === "noten" && (
              <NotenPage
                initialSubject={jumpSubject}
                onClearInitialSubject={() => setJumpSubject(null)}
              />
            )}

            {activePage === "storage" && <StoragePage />}

            {activePage === "settings" && <SettingsPage />}
          </PullToRefresh>
        </main>
      </div>

      {/* Gestapelter Notification-Einschieber oben rechts (kein Überlappen!) */}
      <div className="safe-top-banner pointer-events-none fixed right-4 z-50 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2.5">
        {!updateDismissed && (
          <UpdateBanner
            update={updateNotice}
            installing={installingUpdate}
            progress={updateProgress}
            statusText={updateStatusText}
            onInstall={() => void handleInstallBannerUpdate()}
            onDismiss={() => setUpdateDismissed(true)}
          />
        )}
        <CancellationBanner
          notice={activeNotice}
          onDismiss={handleDismissNotice}
          onOpenPlan={() => setActivePage("planer")}
        />
      </div>

      <Toast />
    </div>
  );
}

export default function App() {
  return (
    <PlanerProvider>
      <AppShell />
    </PlanerProvider>
  );
}
