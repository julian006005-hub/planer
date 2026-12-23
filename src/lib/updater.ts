import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./persistence";

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  notes?: string;
  error?: string;
  isAndroidDownload?: boolean;
  install?: (onProgress?: (percent: number) => void) => Promise<void>;
}

function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

/**
 * Prüft plattformübergreifend auf Updates:
 * - Windows/Desktop: signierter 1-Klick-Install über `tauri-plugin-updater`.
 * - Android: prüft `latest.json` direkt über Rust (`reqwest`) und öffnet den
 *   direkten APK-Download in Chrome über `tauri-plugin-opener`.
 */
export async function checkForAppUpdate(
  currentVersion?: string,
  platform?: string
): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) {
    return {
      available: false,
      error: "Updates stehen nur in der installierten App zur Verfügung.",
    };
  }

  const isAndroid =
    (platform ?? "").toLowerCase().includes("android") ||
    /android/i.test(navigator.userAgent);

  // Android-Pfad: latest.json direkt abrufen & APK-Link im Systembrowser öffnen
  if (isAndroid) {
    try {
      const info = await invoke<{
        version: string;
        notes: string;
        androidUrl: string;
      }>("check_remote_update");
      const curr = currentVersion || "0.0.0";
      if (compareVersions(info.version, curr) > 0) {
        return {
          available: true,
          version: info.version,
          notes: info.notes || undefined,
          isAndroidDownload: true,
          install: async (onProgress) => {
            onProgress?.(100);
            await invoke("open_url_native", { url: info.androidUrl });
          },
        };
      }
      return { available: false };
    } catch (err) {
      return {
        available: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Desktop-Pfad: nativer signierter Auto-Updater
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      return { available: false };
    }

    return {
      available: true,
      version: update.version,
      notes: update.body ?? undefined,
      install: async (onProgress) => {
        let total = 0;
        let downloaded = 0;
        await update.downloadAndInstall((event) => {
          if (event.event === "Started") {
            total = event.data.contentLength ?? 0;
            onProgress?.(0);
          } else if (event.event === "Progress") {
            downloaded += event.data.chunkLength;
            if (total > 0) {
              onProgress?.(Math.min(99, Math.round((downloaded / total) * 100)));
            }
          } else if (event.event === "Finished") {
            onProgress?.(100);
          }
        });
        const { relaunch } = await import("@tauri-apps/plugin-process");
        await relaunch();
      },
    };
  } catch (err) {
    return {
      available: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
