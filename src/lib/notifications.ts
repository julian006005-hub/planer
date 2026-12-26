import { isTauriRuntime } from "./persistence";

const SENT_KEY_PREFIX = "planer_notif_sent_";

/**
 * Fragt einmalig die Berechtigung für echte System-Benachrichtigungen an
 * (Windows Toasts & Android System-Notifications).
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const mod = await import("@tauri-apps/plugin-notification");
    let granted = await mod.isPermissionGranted();
    if (!granted) {
      const res = await mod.requestPermission();
      granted = res === "granted";
    }
    return granted;
  } catch {
    return false;
  }
}

function getAndroidNotifOptions(): {
  icon?: string;
  largeIcon?: string;
  iconColor?: string;
} {
  if (typeof navigator === "undefined" || !/android/i.test(navigator.userAgent)) {
    return {};
  }
  let accent = "#6366f1";
  try {
    const cssVar = getComputedStyle(document.documentElement)
      .getPropertyValue("--accent")
      .trim();
    if (/^#[0-9a-fA-F]{6}$/.test(cssVar)) {
      accent = cssVar;
    }
  } catch {
    // ignore
  }
  return {
    icon: "ic_stat_planer",
    largeIcon: "ic_planer_large",
    iconColor: accent,
  };
}

/**
 * Sendet eine native System-Benachrichtigung auf Windows & Android.
 * Auf Android wird das echte `planer.`-Logo als Small- & Large-Icon verwendet.
 * Mit `dedupeKey` wird jede Meldung höchstens 1× pro Tag ausgelöst (kein Spam beim App-Neustart).
 */
export async function sendNativeNotification(
  title: string,
  body: string,
  dedupeKey?: string
): Promise<boolean> {
  if (!isTauriRuntime()) return false;

  const extraOpts = getAndroidNotifOptions();

  if (dedupeKey) {
    try {
      const storageKey = `${SENT_KEY_PREFIX}${dedupeKey}`;
      if (window.localStorage.getItem(storageKey) === "1") {
        return false;
      }
      const granted = await ensureNotificationPermission();
      if (!granted) return false;

      const mod = await import("@tauri-apps/plugin-notification");
      mod.sendNotification({ title, body, ...extraOpts });
      window.localStorage.setItem(storageKey, "1");
      return true;
    } catch {
      return false;
    }
  }

  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return false;
    const mod = await import("@tauri-apps/plugin-notification");
    mod.sendNotification({ title, body, ...extraOpts });
    return true;
  } catch {
    return false;
  }
}
