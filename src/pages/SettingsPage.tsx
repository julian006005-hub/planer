import { invoke } from "@tauri-apps/api/core";
import {
  CalendarClock,
  Check,
  ChevronDown,
  Cloud,
  Download,
  GraduationCap,
  HardDrive,
  Loader2,
  MapPin,
  Monitor,
  Moon,
  RotateCcw,
  Sun,
  Upload,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CleanSelect } from "../components/CleanSelect";
import { CleanTimePicker } from "../components/CleanTimePicker";
import { SegmentedControl } from "../components/SegmentedControl";
import { loadCloudSyncStatus, type CloudSyncStatus } from "../lib/cloudSync";
import {
  GOOGLE_COLOR_CATEGORIES,
  GOOGLE_COLOR_PALETTE,
  resolveGoogleColorId,
} from "../lib/googleColors";
import { GERMAN_STATES, fetchHolidaysForState } from "../lib/holidays";
import {
  syncVpMobilReferenceWeek,
  testCevexConnection,
} from "../lib/liveSync";
import { isTauriRuntime } from "../lib/persistence";
import { checkForAppUpdate, type UpdateCheckResult } from "../lib/updater";
import { usePlaner } from "../store/usePlanerStore";
import type { ThemeMode } from "../types/planer";

const ACCENT_PRESETS = ["#6366F1", "#3B82F6", "#10B981", "#64748B", "#0EA5E9"];
const HIGHLIGHT_PRESETS = ["#8B5CF6", "#F59E0B", "#06B6D4", "#EC4899"];
const WARN_PRESETS = ["#F43F5E", "#EF4444", "#EA580C", "#E11D48"];

const MODE_OPTIONS = [
  { value: "Dark" as ThemeMode, label: "Dark", icon: Moon },
  { value: "Light" as ThemeMode, label: "Light", icon: Sun },
  { value: "System" as ThemeMode, label: "System", icon: Monitor },
];

type ConnectionKey = "vpmobil" | "cevex" | "google" | "onedrive" | "holidays";

interface ColorRowProps {
  label: string;
  description: string;
  value: string;
  presets: string[];
  onChange: (hex: string) => void;
}

function ColorRow({
  label,
  description,
  value,
  presets,
  onChange,
}: ColorRowProps) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-4 border-t py-3.5 first:border-t-0 first:pt-0 last:pb-0"
      style={{ borderColor: "var(--border)" }}
    >
      <div>
        <div className="text-[13px] font-medium">{label}</div>
        <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
          {description}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {presets.map((hex) => {
          const selected = value.toLowerCase() === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              onClick={() => onChange(hex)}
              title={hex}
              className="flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110"
              style={{
                background: hex,
                boxShadow: selected
                  ? `0 0 0 2px var(--bg-surface), 0 0 0 3.5px ${hex}`
                  : "none",
              }}
            >
              {selected && (
                <Check className="h-3 w-3 text-white" strokeWidth={2.5} />
              )}
            </button>
          );
        })}

        <label
          className="ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            borderColor: "var(--border-strong)",
            color: "var(--text-secondary)",
          }}
        >
          <span
            className="h-3 w-3 rounded-sm"
            style={{ background: value }}
          />
          <span className="tabular-nums uppercase">{value}</span>
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="sr-only"
          />
        </label>
      </div>
    </div>
  );
}

interface ConnectionCardProps {
  icon: typeof Cloud;
  title: string;
  statusText: string;
  statusOk?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function ConnectionCard({
  icon: Icon,
  title,
  statusText,
  statusOk,
  open,
  onToggle,
  children,
}: ConnectionCardProps) {
  return (
    <div
      className={`relative rounded-xl border transition-colors ${open ? "z-30" : "z-0"}`}
      style={{
        background: "var(--bg-app)",
        borderColor: open ? "var(--accent-border)" : "var(--border)",
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        className={`flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)] sm:flex-nowrap ${
          open ? "rounded-t-xl" : "rounded-xl"
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
            style={{
              background: open ? "var(--accent-soft)" : "var(--bg-subtle)",
              color: open ? "var(--accent)" : "var(--text-secondary)",
            }}
          >
            <Icon className="h-4 w-4" strokeWidth={1.85} />
          </div>
          <span className="text-[13.5px] font-medium sm:truncate">{title}</span>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2.5">
          <span
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium"
            style={{
              background: statusOk
                ? "var(--success-soft)"
                : "var(--bg-subtle)",
              color: statusOk ? "var(--success)" : "var(--text-muted)",
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                background: statusOk ? "var(--success)" : "var(--text-muted)",
              }}
            />
            {statusText}
          </span>
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${
              open ? "rotate-180" : ""
            }`}
            style={{ color: "var(--text-muted)" }}
          />
        </div>
      </button>

      {open && (
        <div
          className="animate-slide-up-soft border-t px-4 py-4"
          style={{ borderColor: "var(--border)" }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const { data, appInfo, updateSetting, resetDemoData, showToast } =
    usePlaner();
  const s = data.einstellungen;

  const [openCard, setOpenCard] = useState<ConnectionKey | null>(null);
  const [googleColorsOpen, setGoogleColorsOpen] = useState(false);
  const toggleCard = (key: ConnectionKey) =>
    setOpenCard((prev) => (prev === key ? null : key));

  const vpPass = s.vp_pass ?? "";
  const cevexPass = s.cevex_pass ?? "";
  const [vpBusy, setVpBusy] = useState(false);
  const [cevexBusy, setCevexBusy] = useState(false);
  const [holidayBusy, setHolidayBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const [vpStatus, setVpStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [cevexStatus, setCevexStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const [googleState, setGoogleState] = useState<{
    hasCredentials: boolean;
    connected: boolean;
    email?: string | null;
  }>({ hasCredentials: false, connected: false, email: null });
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>(() =>
    loadCloudSyncStatus()
  );

  useEffect(() => {
    const onStatus = (ev: Event) => {
      const detail = (ev as CustomEvent<CloudSyncStatus>).detail;
      if (detail) setCloudSyncStatus(detail);
    };
    window.addEventListener("planer:cloud-sync-status", onStatus);
    return () => window.removeEventListener("planer:cloud-sync-status", onStatus);
  }, []);

  const [oneDriveState, setOneDriveState] = useState<{
    connected: boolean;
    rootPath: string | null;
  }>({ connected: false, rootPath: null });

  const googleFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    invoke<{ hasCredentials: boolean; connected: boolean; email?: string | null }>("google_status")
      .then((res) => setGoogleState(res))
      .catch(() => {});
    invoke<{ connected: boolean; rootPath: string | null }>("onedrive_status")
      .then((res) => setOneDriveState(res))
      .catch(() => {});
  }, []);

  const handleTestVpMobil = async () => {
    setVpBusy(true);
    setVpStatus(null);
    const res = await syncVpMobilReferenceWeek(
      s.vp_schulnummer,
      s.vp_user,
      vpPass,
      s.vp_klasse,
      s.vp_hidden_courses
    );
    setVpBusy(false);
    setVpStatus({ ok: res.ok, text: res.message });
    if (res.ok) {
      if (res.knownCourses && res.knownCourses.length > 0) {
        updateSetting("vp_known_courses", res.knownCourses);
      }
      if (res.standardPlan && Object.keys(res.standardPlan).length > 0) {
        updateSetting("vp_standard_plan", res.standardPlan);
      }
      if (res.liveDays && Object.keys(res.liveDays).length > 0) {
        updateSetting("vp_live_days", { ...(s.vp_live_days ?? {}), ...res.liveDays });
      }
      showToast(res.message, "success");
    } else {
      showToast(res.message, "warn");
    }
  };

  const handleTestCevex = async () => {
    setCevexBusy(true);
    setCevexStatus(null);
    const res = await testCevexConnection(s.cevex_url, s.cevex_user, cevexPass);
    setCevexBusy(false);
    setCevexStatus({ ok: res.ok, text: res.message });
    showToast(res.message, res.ok ? "success" : "warn");
  };

  const handleSelectBundesland = async (code: string) => {
    updateSetting("bundesland", code);
    setHolidayBusy(true);
    const res = await fetchHolidaysForState(code);
    setHolidayBusy(false);
    if (res.ok) {
      updateSetting("cached_holidays", res.holidays);
      showToast(res.message, "success");
    } else {
      showToast(res.message, "warn");
    }
  };

  const handleImportGoogleCreds = async (file: File) => {
    if (!isTauriRuntime()) {
      showToast("Google OAuth ist in der Desktop-App verfügbar.", "warn");
      return;
    }
    try {
      const json = await file.text();
      const status = await invoke<{ hasCredentials: boolean; connected: boolean }>(
        "google_save_credentials",
        { json }
      );
      setGoogleState(status);
      showToast("credentials.json gespeichert.", "success");
    } catch (err) {
      showToast(String(err), "warn");
    }
  };

  const handleGoogleLogin = async () => {
    if (!isTauriRuntime()) {
      showToast("Bitte starte die Desktop-App für den Google-Login.", "warn");
      return;
    }
    setGoogleBusy(true);
    try {
      const hint = s.saved_connections?.google_email?.trim() || null;
      const status = await invoke<{ hasCredentials: boolean; connected: boolean }>(
        "google_login",
        { loginHint: hint }
      );
      setGoogleState(status);
      window.dispatchEvent(new CustomEvent("planer:google-connected"));
      showToast("Erfolgreich mit Google verbunden! Daten werden abgerufen…", "success");
    } catch (err) {
      showToast(String(err), "warn");
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleGoogleDisconnect = async () => {
    try {
      await invoke("google_disconnect");
      setGoogleState((prev) => ({ ...prev, connected: false }));
      showToast("Google getrennt.");
    } catch (err) {
      showToast(String(err), "warn");
    }
  };

  const daysPct = ((s.warn_tage_arbeit - 1) / (21 - 1)) * 100;
  const ptsPct = ((s.warn_notenpunkte - 1) / (12 - 1)) * 100;

  const activeStateLabel =
    GERMAN_STATES.find((st) => st.value === s.bundesland)?.label ?? "Nicht gewählt";

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(0);
  const [pendingUpdate, setPendingUpdate] = useState<UpdateCheckResult | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateMsg(null);
    const res = await checkForAppUpdate(appInfo?.version, appInfo?.platform);
    setCheckingUpdate(false);
    if (res.available && res.version) {
      setPendingUpdate(res);
      setUpdateMsg(`Neue Version v${res.version} verfügbar!`);
    } else if (res.error) {
      setPendingUpdate(null);
      if (res.error.includes("404") || res.error.toLowerCase().includes("not found")) {
        setUpdateMsg("Du nutzt die aktuelle Version (noch kein GitHub-Release veröffentlicht).");
      } else {
        setUpdateMsg("Konnte gerade nicht auf Updates prüfen (offline oder kein Release).");
      }
    } else {
      setPendingUpdate(null);
      setUpdateMsg("Du nutzt bereits die neueste Version.");
    }
  };

  useEffect(() => {
    const prev = window.__planerOnInstallStatus;
    window.__planerOnInstallStatus = (code, message) => {
      prev?.(code, message);
      setUpdateMsg(message);
      if (code === "ERROR" || code === "ABORTED" || code === "SUCCESS") {
        setInstallingUpdate(false);
      }
    };
    return () => {
      window.__planerOnInstallStatus = prev;
    };
  }, []);

  const handleInstallUpdate = async () => {
    if (!pendingUpdate?.install) return;
    setInstallingUpdate(true);
    setUpdateProgress(0);
    try {
      const outcome = await pendingUpdate.install((pct) => setUpdateProgress(pct));
      if (pendingUpdate.isAndroidDownload) {
        setInstallingUpdate(false);
        if (outcome === "PERMISSION_REQUIRED") {
          setUpdateMsg(
            "Bitte einmalig ‚Aus dieser Quelle installieren‘ erlauben – das Update startet danach sofort automatisch."
          );
          showToast("Einmalige Freigabe in den Android-Einstellungen nötig.", "warn");
        } else if (outcome === "BROWSER_FALLBACK") {
          showToast("Diese alte App-Version nutzt noch den Browser-Download.", "success");
        } else {
          setUpdateMsg("Wird an Android übergeben…");
        }
      }
    } catch (err) {
      setInstallingUpdate(false);
      setUpdateMsg(String(err));
      showToast(`Update fehlgeschlagen: ${String(err)}`, "warn");
    }
  };

  return (
    <div className="animate-page-enter mx-auto w-full max-w-[1040px] px-5 pt-6 pb-24 md:px-8 xl:px-12 md:pt-8 md:pb-12">
      <header>
        <h1 className="text-[24px] font-semibold tracking-[-0.025em] md:text-[26px]">
          Einstellungen
        </h1>
        <p
          className="mt-0.5 text-[13.5px]"
          style={{ color: "var(--text-secondary)" }}
        >
          Erscheinungsbild, Warnschwellen und Verbindungen.
        </p>
      </header>

      {/* Verbindungen – kompakt zugeklappt, erst per Klick aufklappbar */}
      <section
        className="mt-6 rounded-xl border p-5"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border)",
          boxShadow: "var(--shadow-card)",
        }}
      >
        <h2 className="mb-3.5 text-[14px] font-semibold">
          Gespeicherte Verbindungen &amp; Logins
        </h2>

        <div className="space-y-2">
          {/* VpMobil24 */}
          <ConnectionCard
            icon={CalendarClock}
            title="VpMobil24"
            statusText={s.vp_schulnummer ? `Schule ${s.vp_schulnummer}` : "Offen"}
            statusOk={Boolean(s.vp_schulnummer && s.vp_klasse)}
            open={openCard === "vpmobil"}
            onToggle={() => toggleCard("vpmobil")}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                placeholder="Schulnummer (z. B. 10001234)"
                value={s.vp_schulnummer}
                onChange={(e) => updateSetting("vp_schulnummer", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] tabular-nums outline-none focus:border-[var(--accent)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
              <input
                type="text"
                placeholder="Klasse / Jahrgang (z. B. 11)"
                value={s.vp_klasse}
                onChange={(e) => updateSetting("vp_klasse", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
              <input
                type="text"
                placeholder="Benutzername (meist schueler)"
                value={s.vp_user}
                onChange={(e) => updateSetting("vp_user", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
              <input
                type="password"
                placeholder="Passwort"
                value={vpPass}
                onChange={(e) => updateSetting("vp_pass", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={vpBusy}
                onClick={handleTestVpMobil}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ background: "var(--accent)" }}
              >
                {vpBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Verbinden &amp; Plan laden
              </button>
              {vpStatus && (
                <span
                  className="text-[12px]"
                  style={{ color: vpStatus.ok ? "var(--success)" : "var(--warn)" }}
                >
                  {vpStatus.text}
                </span>
              )}
            </div>
          </ConnectionCard>

          {/* Cevex */}
          <ConnectionCard
            icon={GraduationCap}
            title="Cevex (Noten)"
            statusText={s.cevex_user ? s.cevex_user : "Offen"}
            statusOk={Boolean(s.cevex_url && s.cevex_user)}
            open={openCard === "cevex"}
            onToggle={() => toggleCard("cevex")}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="url"
                placeholder="Cevex URL (https://homeinfopoint.de/...)"
                value={s.cevex_url}
                onChange={(e) => updateSetting("cevex_url", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)] sm:col-span-2"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
              <input
                type="text"
                placeholder="Benutzername"
                value={s.cevex_user}
                onChange={(e) => updateSetting("cevex_user", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
              <input
                type="password"
                placeholder="Passwort"
                value={cevexPass}
                onChange={(e) => updateSetting("cevex_pass", e.target.value)}
                className="rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-primary)",
                }}
              />
              <div className="flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[12px]"
                style={{ background: "var(--bg-surface)", borderColor: "var(--border)" }}
              >
                <span>Sync-Uhrzeit</span>
                <CleanTimePicker
                  value={s.cevex_sync_time ?? "19:00"}
                  onChange={(val) => updateSetting("cevex_sync_time", val)}
                  className="w-[100px]"
                  align="right"
                />
              </div>
              <label className="flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-[12px]"
                style={{ background: "var(--bg-surface)", borderColor: "var(--border)" }}
              >
                <span>Beim Öffnen syncen</span>
                <input
                  type="checkbox"
                  checked={s.cevex_sync_on_open ?? true}
                  onChange={(e) => updateSetting("cevex_sync_on_open", e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={cevexBusy}
                onClick={handleTestCevex}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  background: "var(--bg-surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text-primary)",
                }}
              >
                {cevexBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Verbindung prüfen
              </button>
              {cevexStatus && (
                <span
                  className="text-[12px]"
                  style={{ color: cevexStatus.ok ? "var(--success)" : "var(--warn)" }}
                >
                  {cevexStatus.text}
                </span>
              )}
            </div>
          </ConnectionCard>

          {/* Google Kalender & Drive */}
          <ConnectionCard
            icon={Cloud}
            title="Google (Kalender & Drive)"
            statusText={
              googleState.connected
                ? "Verbunden"
                : googleState.hasCredentials
                  ? "Bereit zum Login"
                  : "Nicht verbunden"
            }
            statusOk={googleState.connected}
            open={openCard === "google"}
            onToggle={() => toggleCard("google")}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  placeholder="Google E-Mail (optional, für Vorauswahl)"
                  value={s.saved_connections?.google_email ?? ""}
                  onChange={(e) =>
                    updateSetting("saved_connections", {
                      ...s.saved_connections,
                      google_email: e.target.value,
                    })
                  }
                  className="min-w-[220px] flex-1 rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                  style={{
                    background: "var(--bg-surface)",
                    borderColor: "var(--border)",
                    color: "var(--text-primary)",
                  }}
                />
                {!googleState.connected && (
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={handleGoogleLogin}
                    className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                    style={{ background: "var(--accent)" }}
                  >
                    {googleBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Mit Google anmelden
                  </button>
                )}
                {googleState.connected && (
                  <button
                    type="button"
                    onClick={handleGoogleDisconnect}
                    className="rounded-lg border px-3 py-2 text-[12px] font-medium transition-colors hover:bg-[var(--warn-soft)]"
                    style={{ borderColor: "var(--warn-border)", color: "var(--warn)" }}
                  >
                    Trennen
                  </button>
                )}
              </div>

              {googleState.connected && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5"
                  style={{
                    background: "var(--bg-surface)",
                    borderColor: "var(--border)",
                  }}
                >
                  <label className="flex min-w-0 cursor-pointer items-center gap-2.5 text-[12px]">
                    <input
                      type="checkbox"
                      checked={s.cloud_sync_enabled !== false}
                      onChange={(e) =>
                        updateSetting("cloud_sync_enabled", e.target.checked)
                      }
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium" style={{ color: "var(--text-primary)" }}>
                        Geräte-Sync über Google (Filter, Plan, Noten, Design)
                      </span>
                      <span className="block text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {googleState.email
                          ? `Verknüpft mit ${googleState.email} · ohne Passwörter`
                          : "Synchronisiert PC & Handy automatisch über deinen Google-Account · ohne Passwörter"}
                      </span>
                      {cloudSyncStatus.lastError ? (
                        <span className="mt-0.5 block text-[11px] font-medium" style={{ color: "var(--warn)" }}>
                          Sync-Fehler: {cloudSyncStatus.lastError}
                        </span>
                      ) : cloudSyncStatus.lastSyncedAt ? (
                        <span className="mt-0.5 block text-[11px]" style={{ color: "var(--success)" }}>
                          Zuletzt abgeglichen:{" "}
                          {new Date(cloudSyncStatus.lastSyncedAt).toLocaleTimeString("de-DE", {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                          {cloudSyncStatus.lastDevice ? ` (${cloudSyncStatus.lastDevice})` : ""}
                        </span>
                      ) : null}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent("planer:cloud-sync-now"))}
                    className="shrink-0 rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border-strong)",
                      color: "var(--text-primary)",
                    }}
                  >
                    Jetzt abgleichen
                  </button>
                </div>
              )}

              {!googleState.hasCredentials && !googleState.connected && (
                <div className="flex flex-wrap items-center gap-2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                  <span>Einmalig nötig:</span>
                  <button
                    type="button"
                    onClick={() => googleFileRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border-strong)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <Upload className="h-3 w-3" />
                    credentials.json wählen
                  </button>
                </div>
              )}

              <input
                ref={googleFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportGoogleCreds(f);
                  e.target.value = "";
                }}
              />
            </div>
          </ConnectionCard>

          {/* OneDrive */}
          <ConnectionCard
            icon={HardDrive}
            title="OneDrive"
            statusText={oneDriveState.connected ? "Verbunden" : "Wird erkannt"}
            statusOk={oneDriveState.connected}
            open={openCard === "onedrive"}
            onToggle={() => toggleCard("onedrive")}
          >
            <div className="text-[12.5px]" style={{ color: "var(--text-secondary)" }}>
              {oneDriveState.connected && oneDriveState.rootPath
                ? `Lokaler Ordner aktiv: ${oneDriveState.rootPath}`
                : "Auf Windows wird automatisch dein lokaler OneDrive-Ordner eingebunden. Für Android & andere PCs ohne OneDrive-Ordner folgt der Microsoft-Browser-Login (Client-ID erforderlich)."}
            </div>
          </ConnectionCard>

          {/* Bundesland & Ferien */}
          <ConnectionCard
            icon={MapPin}
            title="Bundesland & Ferien"
            statusText={activeStateLabel}
            statusOk={Boolean(s.cached_holidays && s.cached_holidays.length > 0)}
            open={openCard === "holidays"}
            onToggle={() => toggleCard("holidays")}
          >
            <div className="flex flex-wrap items-center gap-3">
              <CleanSelect
                value={s.bundesland ?? ""}
                placeholder="Bundesland wählen…"
                options={GERMAN_STATES}
                onChange={handleSelectBundesland}
                className="w-full sm:w-[260px]"
              />
              {holidayBusy && (
                <Loader2
                  className="h-4 w-4 animate-spin"
                  style={{ color: "var(--accent)" }}
                />
              )}
            </div>
          </ConnectionCard>
        </div>
      </section>

      {/* Erscheinungsbild */}
      <section
        className="mt-4 rounded-xl border p-5"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border)",
          boxShadow: "var(--shadow-card)",
        }}
      >
        <h2 className="text-[14px] font-semibold">
          Erscheinungsbild &amp; Farben
        </h2>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 pb-3.5">
          <div>
            <div className="text-[13px] font-medium">Farbmodus</div>
            <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              Dark, Light oder automatisch nach System.
            </div>
          </div>

          <SegmentedControl
            size="sm"
            options={MODE_OPTIONS}
            value={s.theme_mode}
            onChange={(mode) => {
              updateSetting("theme_mode", mode);
              showToast(`${mode}-Mode aktiviert.`);
            }}
          />
        </div>

        <ColorRow
          label="Akzentfarbe"
          description="Buttons, Fortschritt & Navigation."
          value={s.accent_color}
          presets={ACCENT_PRESETS}
          onChange={(hex) => {
            updateSetting("accent_color", hex);
            showToast("Akzentfarbe aktualisiert.");
          }}
        />
        <ColorRow
          label="Highlight-Farbe"
          description="Klausuren, Abgaben & Termine."
          value={s.highlight_color}
          presets={HIGHLIGHT_PRESETS}
          onChange={(hex) => {
            updateSetting("highlight_color", hex);
            showToast("Highlight-Farbe aktualisiert.");
          }}
        />
        <ColorRow
          label="Warnfarbe"
          description="Unterkurse & Ausfälle."
          value={s.warn_color}
          presets={WARN_PRESETS}
          onChange={(hex) => {
            updateSetting("warn_color", hex);
            showToast("Warnfarbe aktualisiert.", "warn");
          }}
        />

        {/* Stil & kleine Design-Effekte */}
        <div
          className="mt-1 border-t pt-4"
          style={{ borderColor: "var(--border)" }}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-medium">Stil &amp; Effekte</div>
              <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                Farbverläufe, Balken-Animationen und dezente Akzente (GPU-schonend).
              </div>
            </div>
            {/* Live-Vorschau */}
            <div
              className="planer-lift-card flex items-center gap-3 rounded-lg border px-3 py-2"
              style={{
                borderColor: "var(--border)",
                background: "var(--bg-app)",
              }}
            >
              <div className="planer-avg-ring-wrap relative h-10 w-10 shrink-0">
                <svg viewBox="0 0 40 40" className="h-full w-full" aria-hidden="true">
                  <defs>
                    <linearGradient id="previewAvgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="var(--accent)" />
                      <stop offset="100%" stopColor="var(--highlight)" />
                    </linearGradient>
                  </defs>
                  <circle cx="20" cy="20" r="15.5" fill="none" stroke="var(--slider-track)" strokeWidth="4" />
                  <circle
                    cx="20"
                    cy="20"
                    r="15.5"
                    fill="none"
                    stroke="url(#previewAvgGrad)"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray="97.39"
                    strokeDashoffset="23.37"
                    transform="rotate(-90 20 20)"
                  />
                </svg>
                <span className="planer-avg-num pointer-events-none absolute inset-0 flex items-center justify-center text-[9.5px] font-bold tabular-nums">
                  11,4
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="planer-pulse-dot" aria-hidden="true" />
                  <span className="planer-avg-num text-[14px] font-bold tabular-nums">
                    Ø 11,4
                  </span>
                </div>
                <div
                  className="mt-1 h-1.5 w-32 overflow-hidden rounded-full"
                  style={{ background: "var(--bg-subtle)" }}
                >
                  <div
                    className="planer-bar h-full w-[78%] rounded-full"
                    style={{ background: "var(--accent)" }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-medium">Fächer- &amp; Notenbalken</div>
                <div className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                  Einfarbig schlicht oder mit Verlauf von Akzent zu Highlight.
                </div>
              </div>
              <SegmentedControl
                size="sm"
                options={[
                  { value: "solid" as const, label: "Schlicht" },
                  { value: "gradient" as const, label: "Farbverlauf" },
                ]}
                value={s.bar_style ?? "solid"}
                onChange={(val) => updateSetting("bar_style", val)}
              />
            </div>

            {(
              [
                {
                  key: "bar_animation" as const,
                  label: "Balken-Animation",
                  desc: "Sanftes Einblenden und dezenter Licht-Shimmer.",
                  checked: Boolean(s.bar_animation),
                },
                {
                  key: "accent_glow" as const,
                  label: "Akzent-Leuchten (Glow)",
                  desc: "Subtiler Farbschein an Balken und Fokus-Karte.",
                  checked: Boolean(s.accent_glow),
                },
                {
                  key: "card_accent_strip" as const,
                  label: "Farbstreifen auf Fokus-Karte",
                  desc: "Schlanke 2-px-Linie im Akzent-Verlauf oben an der Karte.",
                  checked: Boolean(s.card_accent_strip),
                },
                {
                  key: "avg_gradient_text" as const,
                  label: "Verlaufs-Ziffern (Gesamtschnitt)",
                  desc: "Stellt den Schnitt im Verlauf von Akzent zu Highlight dar.",
                  checked: Boolean(s.avg_gradient_text),
                },
                {
                  key: "avg_ring" as const,
                  label: "Schnitt-Ring (CSS)",
                  desc: "Kompakter Fortschrittsring direkt neben dem Gesamtschnitt.",
                  checked: Boolean(s.avg_ring),
                },
                {
                  key: "card_hover_lift" as const,
                  label: "Sanftes Karten-Lift & Kante",
                  desc: "Leichtes Anheben & dezente Akzent-Kante beim Überfahren.",
                  checked: Boolean(s.card_hover_lift),
                },
                {
                  key: "live_pulse_dot" as const,
                  label: "Live-Status-Punkt",
                  desc: "Dezenter Puls bei Terminen in den nächsten 3 Tagen.",
                  checked: Boolean(s.live_pulse_dot),
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border px-3 py-2.5 transition-colors hover:bg-[var(--bg-subtle)]"
                style={{
                  borderColor: "var(--border)",
                  background: opt.checked ? "var(--accent-soft)" : "transparent",
                }}
              >
                <div>
                  <div className="text-[12.5px] font-medium">{opt.label}</div>
                  <div className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                    {opt.desc}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={opt.checked}
                  onChange={(e) => updateSetting(opt.key, e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
              </label>
            ))}
          </div>
        </div>
        {/* Separat ausklappbare Karte: Google-Kalender-Farben */}
        <div
          className="mt-4 rounded-xl border"
          style={{
            borderColor: googleColorsOpen ? "var(--accent-border)" : "var(--border)",
            background: "var(--bg-app)",
          }}
        >
          <button
            type="button"
            onClick={() => setGoogleColorsOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)]"
          >
            <div className="min-w-0">
              <div className="text-[13px] font-medium">
                Farben im Google Kalender
              </div>
              <div className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                11 Kategorien für Stunden, Pausen, Ausfall, Klausuren, Referate &amp; Hausaufgaben.
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden items-center gap-1 sm:flex" aria-hidden="true">
                {["school", "klausur", "referat", "hausaufgabe"].map((k) => {
                  const id = resolveGoogleColorId(s.google_colors, k);
                  const hex = GOOGLE_COLOR_PALETTE.find((c) => c.id === id)?.hex ?? "#5484ed";
                  return (
                    <span
                      key={k}
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: hex }}
                    />
                  );
                })}
              </span>
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${
                  googleColorsOpen ? "rotate-180" : ""
                }`}
                style={{ color: "var(--text-muted)" }}
              />
            </div>
          </button>

          {googleColorsOpen && (
            <div
              className="border-t px-4 py-3"
              style={{ borderColor: "var(--border)" }}
            >
              {s.google_colors && Object.keys(s.google_colors).length > 0 && (
                <div className="mb-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => updateSetting("google_colors", {})}
                    className="rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    Auf Standard zurücksetzen
                  </button>
                </div>
              )}

              <div className="divide-y" style={{ borderColor: "var(--border)" }}>
                {GOOGLE_COLOR_CATEGORIES.map((cat) => {
                  const activeId = resolveGoogleColorId(s.google_colors, cat.key);
                  return (
                    <div
                      key={cat.key}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <span className="text-[12px] font-medium" style={{ color: "var(--text-secondary)" }}>
                        {cat.label}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {GOOGLE_COLOR_PALETTE.map((col) => {
                          const selected = activeId === col.id;
                          return (
                            <button
                              key={col.id}
                              type="button"
                              title={col.label}
                              aria-label={`${cat.label}: ${col.label}`}
                              onClick={() =>
                                updateSetting("google_colors", {
                                  ...(s.google_colors ?? {}),
                                  [cat.key]: col.id,
                                })
                              }
                              className="flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110"
                              style={{
                                background: col.hex,
                                boxShadow: selected
                                  ? "0 0 0 2px var(--bg-surface), 0 0 0 3.5px var(--text-primary)"
                                  : "inset 0 0 0 1px rgba(0,0,0,0.18)",
                              }}
                            >
                              {selected && (
                                <Check className="h-3 w-3 text-[#111318]" strokeWidth={3} />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Warnschwellen */}
      <section
        className="mt-4 rounded-xl border p-5"
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border)",
          boxShadow: "var(--shadow-card)",
        }}
      >
        <h2 className="text-[14px] font-semibold">Persönliche Warnschwellen</h2>

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <label htmlFor="warn-days" className="text-[13px] font-medium">
              Vor Klausuren/Arbeiten warnen (Tage vorher)
            </label>
            <div className="flex items-center gap-2.5">
              <input
                id="warn-days"
                type="range"
                min={1}
                max={21}
                step={1}
                value={s.warn_tage_arbeit}
                onChange={(e) =>
                  updateSetting("warn_tage_arbeit", Number(e.target.value))
                }
                className="clean-range w-36"
                style={
                  {
                    "--thumb-color": "var(--accent)",
                    background: `linear-gradient(to right, var(--accent) 0%, var(--accent) ${daysPct}%, var(--slider-track) ${daysPct}%, var(--slider-track) 100%)`,
                  } as CSSProperties
                }
              />
              <span
                className="w-16 rounded-md border px-2 py-1 text-center text-[12px] font-semibold tabular-nums"
                style={{
                  background: "var(--bg-subtle)",
                  borderColor: "var(--border)",
                }}
              >
                {s.warn_tage_arbeit} T.
              </span>
            </div>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-4 border-t pt-4"
            style={{ borderColor: "var(--border)" }}
          >
            <label htmlFor="warn-points" className="text-[13px] font-medium">
              Warnung wenn Fachschnitt unter (Punkte)
            </label>
            <div className="flex items-center gap-2.5">
              <input
                id="warn-points"
                type="range"
                min={1}
                max={12}
                step={0.5}
                value={s.warn_notenpunkte}
                onChange={(e) =>
                  updateSetting("warn_notenpunkte", Number(e.target.value))
                }
                className="clean-range w-36"
                style={
                  {
                    "--thumb-color": "var(--warn)",
                    background: `linear-gradient(to right, var(--warn) 0%, var(--warn) ${ptsPct}%, var(--slider-track) ${ptsPct}%, var(--slider-track) 100%)`,
                  } as CSSProperties
                }
              />
              <span
                className="w-16 rounded-md border px-2 py-1 text-center text-[12px] font-semibold tabular-nums"
                style={{
                  background: "var(--bg-subtle)",
                  borderColor: "var(--border)",
                }}
              >
                {s.warn_notenpunkte.toFixed(1)} P
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Laufzeit-, Update- & Speicherinfo */}
      <section
        className="mt-4 rounded-xl border p-5"
        style={{
          background: "var(--bg-surface)",
          borderColor: pendingUpdate?.available ? "var(--accent-border)" : "var(--border)",
          boxShadow: "var(--shadow-card)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13px] font-medium">
              {appInfo
                ? `${appInfo.name} v${appInfo.version} · ${appInfo.platform}`
                : "Browser-Vorschau"}
            </div>
            <div
              className="mt-0.5 truncate text-[11.5px]"
              style={{ color: "var(--text-muted)" }}
            >
              {appInfo ? appInfo.dataPath : "Lokal im Browser gespeichert."}
            </div>
            {updateMsg && (
              <div
                className="mt-1.5 text-[12px] font-medium"
                style={{
                  color: pendingUpdate?.available ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                {updateMsg}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pendingUpdate?.available ? (
              <button
                type="button"
                disabled={installingUpdate}
                onClick={() => void handleInstallUpdate()}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ background: "var(--accent)" }}
              >
                {installingUpdate ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {installingUpdate
                  ? `Lädt… ${updateProgress}%`
                  : `v${pendingUpdate.version} installieren`}
              </button>
            ) : (
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => void handleCheckUpdate()}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
                style={{
                  borderColor: "var(--border-strong)",
                  color: "var(--text-secondary)",
                }}
              >
                {checkingUpdate ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {checkingUpdate ? "Prüft…" : "Nach Updates suchen"}
              </button>
            )}

            <button
              type="button"
              onClick={resetDemoData}
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: "var(--border-strong)",
                color: "var(--text-secondary)",
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Alle Daten leeren
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
