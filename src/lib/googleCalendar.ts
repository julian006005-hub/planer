import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./persistence";
import type { PlanerData, StandardPlanSlot, Termin } from "../types/planer";

export interface CalendarSyncResult {
  ok: boolean;
  message: string;
  untilDate: string;
  schoolCount: number;
  examCount: number;
  reminderCount: number;
  createdCount?: number;
  updatedCount?: number;
  deletedCount?: number;
  unchangedCount?: number;
  eventIdMap?: Record<string, string>;
}

export interface CalendarPullResult {
  ok: boolean;
  message: string;
  updatedTermine: Termin[];
  addedTermine: Termin[];
  deletedIds: number[];
  confirmedEventIds: Record<string, string>;
  pulledLiveDays?: Record<string, StandardPlanSlot[]>;
}

export async function isGoogleConnected(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const st = await invoke<{ connected: boolean }>("google_status");
    return Boolean(st.connected);
  } catch {
    return false;
  }
}

export async function syncGoogleCalendarNow(
  data: PlanerData,
  onlyDates?: string[]
): Promise<CalendarSyncResult> {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      message: "Google Kalender Sync läuft in der Desktop-App.",
      untilDate: "",
      schoolCount: 0,
      examCount: 0,
      reminderCount: 0,
    };
  }

  const connected = await isGoogleConnected();
  if (!connected) {
    return {
      ok: false,
      message: "Bitte verbinde dich zuerst unter Einstellungen → Google.",
      untilDate: "",
      schoolCount: 0,
      examCount: 0,
      reminderCount: 0,
    };
  }

  try {
    return await invoke<CalendarSyncResult>("google_sync_calendar", {
      standardPlan: data.einstellungen.vp_standard_plan ?? {},
      liveDays: data.einstellungen.vp_live_days ?? {},
      hiddenCourses: data.einstellungen.vp_hidden_courses ?? [],
      holidays: data.einstellungen.cached_holidays ?? [],
      termine: data.termine ?? [],
      onlyDates: onlyDates && onlyDates.length > 0 ? onlyDates : null,
      googleColors: data.einstellungen.google_colors ?? {},
    });
  } catch (err) {
    return {
      ok: false,
      message: String(err),
      untilDate: "",
      schoolCount: 0,
      examCount: 0,
      reminderCount: 0,
    };
  }
}

export async function pullGoogleCalendarNow(
  termine: Termin[]
): Promise<CalendarPullResult> {
  if (!isTauriRuntime()) {
    return {
      ok: false,
      message: "Google Kalender Sync läuft in der Desktop-App.",
      updatedTermine: [],
      addedTermine: [],
      deletedIds: [],
      confirmedEventIds: {},
      pulledLiveDays: {},
    };
  }

  const connected = await isGoogleConnected();
  if (!connected) {
    return {
      ok: false,
      message: "Nicht mit Google verbunden.",
      updatedTermine: [],
      addedTermine: [],
      deletedIds: [],
      confirmedEventIds: {},
      pulledLiveDays: {},
    };
  }

  try {
    return await invoke<CalendarPullResult>("google_pull_calendar", {
      termine,
    });
  } catch (err) {
    return {
      ok: false,
      message: String(err),
      updatedTermine: [],
      addedTermine: [],
      deletedIds: [],
      confirmedEventIds: {},
      pulledLiveDays: {},
    };
  }
}
