import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./persistence";
import type {
  DashboardFocusConfig,
  DashboardWidgetConfig,
  HolidayEntry,
  NoteEntry,
  PlanerData,
  StandardPlanSlot,
  Termin,
  ThemeMode,
} from "../types/planer";

export interface CloudSyncPayload {
  vp_hidden_courses: string[];
  vp_known_courses: string[];
  vp_standard_plan: Record<string, StandardPlanSlot[]>;
  vp_live_days: Record<string, StandardPlanSlot[]>;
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
  noten: NoteEntry[];
  termine: Termin[];
}

export interface CloudSyncEnvelope {
  schemaVersion: 1;
  updatedAt: number;
  device: string;
  payload: CloudSyncPayload;
}

const LAST_SYNC_TS_KEY = "planer_cloud_sync_ts_v1";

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
    bundesland: s.bundesland,
    cached_holidays: s.cached_holidays ?? [],
    theme_mode: s.theme_mode,
    accent_color: s.accent_color,
    highlight_color: s.highlight_color,
    warn_color: s.warn_color,
    warn_tage_arbeit: s.warn_tage_arbeit,
    warn_notenpunkte: s.warn_notenpunkte,
    dashboard_focus: s.dashboard_focus,
    dashboard_widgets: s.dashboard_widgets,
    subject_targets: s.subject_targets,
    noten: data.noten ?? [],
    termine: data.termine ?? [],
  };
}

export function buildCloudSyncSignature(data: PlanerData): string {
  return JSON.stringify(buildCloudSyncPayload(data));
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
    Object.keys(s.subject_targets ?? {}).length > 0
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
    return { ok: true, updatedAt };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}
