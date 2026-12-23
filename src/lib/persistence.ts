import { invoke } from "@tauri-apps/api/core";
import type { AppInfo, PlanerData } from "../types/planer";

const LOCAL_STORAGE_KEY = "schulplaner_v2_preview_data";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function fetchAppInfo(): Promise<AppInfo | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<AppInfo>("get_app_info");
  } catch {
    return null;
  }
}

export async function loadPlanerData(): Promise<PlanerData | null> {
  if (isTauriRuntime()) {
    try {
      const raw = await invoke<string | null>("load_planer_data");
      if (!raw) return null;
      return JSON.parse(raw) as PlanerData;
    } catch {
      return null;
    }
  }

  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PlanerData) : null;
  } catch {
    return null;
  }
}

export async function savePlanerData(data: PlanerData): Promise<void> {
  const json = JSON.stringify(data, null, 2);
  if (isTauriRuntime()) {
    try {
      await invoke("save_planer_data", { json });
    } catch {
      // Beim ersten Start ggf. ignorieren, Fehler später im Toast melden
    }
    return;
  }

  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, json);
  } catch {
    // Quota/Privacy Mode ignorieren
  }
}
