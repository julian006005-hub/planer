import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./persistence";
import type {
  CloudProvider,
  DashboardFocusConfig,
  DashboardWidgetConfig,
  HolidayEntry,
  NoteEntry,
  PlanerData,
  StandardPlanSlot,
  StorageViewMode,
  Termin,
  ThemeMode,
} from "../types/planer";

export interface CloudSyncPayload {
  vp_hidden_courses: string[];
  vp_known_courses: string[];
  vp_standard_plan: Record<string, StandardPlanSlot[]>;
  vp_live_days: Record<string, StandardPlanSlot[]>;
  vp_schulnummer?: string;
  vp_user?: string;
  vp_klasse?: string;
  cevex_url?: string;
  cevex_user?: string;
  cevex_auto_sync?: boolean;
  cevex_sync_time?: string;
  cevex_sync_on_open?: boolean;
  active_cloud?: CloudProvider;
  storage_view_mode?: StorageViewMode;
  bundesland?: string;
  cached_holidays?: HolidayEntry[];
  theme_mode: ThemeMode;
  accent_color: string;
  highlight_color: string;
  warn_color: string;
  warn_tage_arbeit: number;
  warn_notenpunkte: number;
  dashboard_focus?: DashboardFocusConfig;
  dashboard_widgets?: DashboardWidgetConfig[];
  subject_targets?: Record<string, number>;
  custom_subjects?: string[];
  cevex_hidden_subjects?: string[];
  google_colors?: Record<string, string>;
  bar_style?: "solid" | "gradient";
  bar_animation?: boolean;
  accent_glow?: boolean;
  card_accent_strip?: boolean;
  avg_gradient_text?: boolean;
  avg_ring?: boolean;
  card_hover_lift?: boolean;
  live_pulse_dot?: boolean;
  noten: NoteEntry[];
  termine: Termin[];
}

export interface CloudSyncEnvelope {
  schemaVersion: 1;
  updatedAt: number;
  device: string;
  payload: CloudSyncPayload;
}

export interface CloudSyncStatus {
  lastSyncedAt?: number;
  lastDevice?: string;
  lastError?: string | null;
}

const LAST_SYNC_TS_KEY = "planer_cloud_sync_ts_v3";
const SYNC_STATUS_KEY = "planer_cloud_sync_status_v2";

export function getLastCloudSyncTs(): number {
  const raw = window.localStorage.getItem(LAST_SYNC_TS_KEY);
  const num = raw ? Number(raw) : 0;
  return Number.isFinite(num) ? num : 0;
}

export function setLastCloudSyncTs(ts: number): void {
  if (Number.isFinite(ts) && ts > 0) {
    window.localStorage.setItem(LAST_SYNC_TS_KEY, String(ts));
  }
}

export function loadCloudSyncStatus(): CloudSyncStatus {
  try {
    const raw = window.localStorage.getItem(SYNC_STATUS_KEY);
    return raw ? (JSON.parse(raw) as CloudSyncStatus) : {};
  } catch {
    return {};
  }
}

export function saveCloudSyncStatus(status: CloudSyncStatus): void {
  try {
    window.localStorage.setItem(SYNC_STATUS_KEY, JSON.stringify(status));
    window.dispatchEvent(
      new CustomEvent("planer:cloud-sync-status", { detail: status })
    );
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Erstellt einen bereinigten Snapshot OHNE Passwörter oder Tokens!
 */
export function buildCloudSyncPayload(data: PlanerData): CloudSyncPayload {
  const s = data.einstellungen;
  return {
    vp_hidden_courses: [...(s.vp_hidden_courses ?? [])].sort(),
    vp_known_courses: [...(s.vp_known_courses ?? [])].sort(),
    vp_standard_plan: s.vp_standard_plan ?? {},
    vp_live_days: s.vp_live_days ?? {},
    vp_schulnummer: s.vp_schulnummer ?? "",
    vp_user: s.vp_user ?? "",
    vp_klasse: s.vp_klasse ?? "",
    cevex_url: s.cevex_url ?? "",
    cevex_user: s.cevex_user ?? "",
    cevex_auto_sync: Boolean(s.cevex_auto_sync),
    cevex_sync_time: s.cevex_sync_time ?? "19:00",
    cevex_sync_on_open: s.cevex_sync_on_open ?? true,
    active_cloud: s.active_cloud ?? "Google Drive",
    storage_view_mode: s.storage_view_mode ?? "split",
    bundesland: s.bundesland ?? "",
    cached_holidays: s.cached_holidays ?? [],
    theme_mode: s.theme_mode,
    accent_color: s.accent_color,
    highlight_color: s.highlight_color,
    warn_color: s.warn_color,
    warn_tage_arbeit: s.warn_tage_arbeit,
    warn_notenpunkte: s.warn_notenpunkte,
    dashboard_focus: s.dashboard_focus ?? { mode: "auto" },
    dashboard_widgets: s.dashboard_widgets ?? [],
    subject_targets: s.subject_targets ?? {},
    custom_subjects: [...(s.custom_subjects ?? [])].sort(),
    cevex_hidden_subjects: [...(s.cevex_hidden_subjects ?? [])].sort(),
    google_colors: s.google_colors ?? {},
    bar_style: s.bar_style ?? "solid",
    bar_animation: Boolean(s.bar_animation),
    accent_glow: Boolean(s.accent_glow),
    card_accent_strip: Boolean(s.card_accent_strip),
    avg_gradient_text: Boolean(s.avg_gradient_text),
    avg_ring: Boolean(s.avg_ring),
    card_hover_lift: Boolean(s.card_hover_lift),
    live_pulse_dot: Boolean(s.live_pulse_dot),
    noten: data.noten ?? [],
    termine: data.termine ?? [],
  };
}

/**
 * Normalisiert auch vom Server geladene Payloads auf exakt dieselbe Feld-Reihenfolge,
 * damit gezogene und lokale Signaturen immer 1:1 übereinstimmen.
 */
export function normalizeCloudSignature(payload: CloudSyncPayload): string {
  return JSON.stringify({
    vp_hidden_courses: [...(payload.vp_hidden_courses ?? [])].sort(),
    vp_known_courses: [...(payload.vp_known_courses ?? [])].sort(),
    vp_standard_plan: payload.vp_standard_plan ?? {},
    vp_live_days: payload.vp_live_days ?? {},
    vp_schulnummer: payload.vp_schulnummer ?? "",
    vp_user: payload.vp_user ?? "",
    vp_klasse: payload.vp_klasse ?? "",
    cevex_url: payload.cevex_url ?? "",
    cevex_user: payload.cevex_user ?? "",
    cevex_auto_sync: Boolean(payload.cevex_auto_sync),
    cevex_sync_time: payload.cevex_sync_time ?? "19:00",
    cevex_sync_on_open: payload.cevex_sync_on_open ?? true,
    active_cloud: payload.active_cloud ?? "Google Drive",
    storage_view_mode: payload.storage_view_mode ?? "split",
    bundesland: payload.bundesland ?? "",
    cached_holidays: payload.cached_holidays ?? [],
    theme_mode: payload.theme_mode,
    accent_color: payload.accent_color,
    highlight_color: payload.highlight_color,
    warn_color: payload.warn_color,
    warn_tage_arbeit: payload.warn_tage_arbeit,
    warn_notenpunkte: payload.warn_notenpunkte,
    dashboard_focus: payload.dashboard_focus ?? { mode: "auto" },
    dashboard_widgets: payload.dashboard_widgets ?? [],
    subject_targets: payload.subject_targets ?? {},
    custom_subjects: [...(payload.custom_subjects ?? [])].sort(),
    cevex_hidden_subjects: [...(payload.cevex_hidden_subjects ?? [])].sort(),
    google_colors: payload.google_colors ?? {},
    bar_style: payload.bar_style ?? "solid",
    bar_animation: Boolean(payload.bar_animation),
    accent_glow: Boolean(payload.accent_glow),
    card_accent_strip: Boolean(payload.card_accent_strip),
    avg_gradient_text: Boolean(payload.avg_gradient_text),
    avg_ring: Boolean(payload.avg_ring),
    card_hover_lift: Boolean(payload.card_hover_lift),
    live_pulse_dot: Boolean(payload.live_pulse_dot),
    noten: payload.noten ?? [],
    termine: payload.termine ?? [],
  });
}

export function buildCloudSyncSignature(data: PlanerData): string {
  return normalizeCloudSignature(buildCloudSyncPayload(data));
}

export function hasAnyMeaningfulData(data: PlanerData): boolean {
  const s = data.einstellungen;
  return (
    (data.noten?.length ?? 0) > 0 ||
    (data.termine?.length ?? 0) > 0 ||
    (s.vp_hidden_courses?.length ?? 0) > 0 ||
    (s.vp_known_courses?.length ?? 0) > 0 ||
    Object.keys(s.vp_standard_plan ?? {}).length > 0 ||
    Object.keys(s.vp_live_days ?? {}).length > 0 ||
    Boolean(s.bundesland) ||
    Object.keys(s.subject_targets ?? {}).length > 0 ||
    (s.custom_subjects?.length ?? 0) > 0 ||
    (s.cevex_hidden_subjects?.length ?? 0) > 0
  );
}

export async function pullCloudSnapshot(): Promise<{
  ok: boolean;
  envelope: CloudSyncEnvelope | null;
  error?: string;
}> {
  if (!isTauriRuntime()) return { ok: false, envelope: null };
  try {
    const raw = await invoke<string | null>("google_cloud_sync_pull");
    if (!raw) return { ok: true, envelope: null };
    const parsed = JSON.parse(raw) as CloudSyncEnvelope;
    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      typeof parsed.updatedAt !== "number" ||
      !parsed.payload
    ) {
      return { ok: true, envelope: null };
    }
    return { ok: true, envelope: parsed };
  } catch (err) {
    return { ok: false, envelope: null, error: String(err) };
  }
}

export async function pushCloudSnapshot(
  data: PlanerData,
  device: string
): Promise<{ ok: boolean; updatedAt?: number; error?: string }> {
  if (!isTauriRuntime()) return { ok: false };
  // Schutz: Ein komplett leeres neues Gerät überschreibt niemals den Cloud-Stand!
  if (!hasAnyMeaningfulData(data)) {
    return { ok: true };
  }
  const updatedAt = Date.now();
  const envelope: CloudSyncEnvelope = {
    schemaVersion: 1,
    updatedAt,
    device,
    payload: buildCloudSyncPayload(data),
  };
  try {
    await invoke("google_cloud_sync_push", {
      json: JSON.stringify(envelope),
    });
    setLastCloudSyncTs(updatedAt);
    saveCloudSyncStatus({
      lastSyncedAt: updatedAt,
      lastDevice: device,
      lastError: null,
    });
    return { ok: true, updatedAt };
  } catch (err) {
    const msg = String(err);
    saveCloudSyncStatus({
      ...loadCloudSyncStatus(),
      lastError: msg,
    });
    return { ok: false, error: msg };
  }
}
