import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime } from "./persistence";

export type InstallOutcome =
  | "OK"
  | "PERMISSION_REQUIRED"
  | "BROWSER_FALLBACK";

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  notes?: string;
  error?: string;
  isAndroidDownload?: boolean;
  install?: (onProgress?: (percent: number) => void) => Promise<InstallOutcome | void>;
}

declare global {
  interface Window {
    PlanerUpdater?: {
      canInstallPackages: () => boolean;
      installApk: (path: string) => string;
      openLegacyInstaller?: () => string;
    };
    __planerOnInstallStatus?: (code: string, message: string) => void;
  }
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
 * - Android: lädt die signierte APK direkt im Hintergrund in den App-Cache
 *   und startet den nativen Android-Paket-Installer ohne Browser-Umleitung.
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

  // Android-Pfad: In-App Download mit Fortschritt + nativer Installer (FileProvider)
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
            const bridge = window.PlanerUpdater;
            if (!bridge) {
              // Fallback nur für sehr alte APK-Builds ohne native Updater-Bridge
              onProgress?.(100);
              await invoke("open_url_native", { url: info.androidUrl });
              return "BROWSER_FALLBACK";
            }

            onProgress?.(0);
            const unlisten = await listen<number>("android-update-progress", (event) => {
              if (typeof event.payload === "number") {
                onProgress?.(event.payload);
              }
            });

            try {
              const apkPath = await invoke<string>("download_android_update", {
                url: info.androidUrl,
              });
              onProgress?.(100);
              const result = bridge.installApk(apkPath);
              if (result === "PERMISSION_REQUIRED") {
                return "PERMISSION_REQUIRED";
              }
              if (result.startsWith("ERROR:")) {
                throw new Error(result.slice(6) || "Installer konnte nicht gestartet werden.");
              }
              return "OK";
            } finally {
              unlisten();
            }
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
        await new Promise((resolve) => window.setTimeout(resolve, 300));
        try {
          const { relaunch } = await import("@tauri-apps/plugin-process");
          await relaunch();
        } catch {
          // Installer startet die neue Version meist selbstständig neu
        }
        return "OK";
      },
    };
  } catch (err) {
    return {
      available: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
