import { Download, Loader2, X } from "lucide-react";
import type { UpdateCheckResult } from "../lib/updater";

interface UpdateBannerProps {
  update: UpdateCheckResult | null;
  installing: boolean;
  progress: number;
  statusText?: string | null;
  onInstall: () => void;
  onDismiss: () => void;
}

/**
 * Schlanker Einschieber oben rechts (Windows & Android) für verfügbare App-Updates.
 */
export function UpdateBanner({
  update,
  installing,
  progress,
  statusText,
  onInstall,
  onDismiss,
}: UpdateBannerProps) {
  if (!update?.available || !update.version) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-top-right-in pointer-events-auto w-full overflow-hidden rounded-xl border"
      style={{
        background: "var(--bg-surface)",
        borderColor: "var(--accent-border)",
        boxShadow: "var(--shadow-pop)",
      }}
    >
      <div className="flex items-start gap-3 p-3.5">
        <div
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{
            background: "var(--accent-soft)",
            color: "var(--accent)",
          }}
        >
          {installing ? (
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} />
          ) : (
            <Download className="h-4 w-4" strokeWidth={2.2} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[13px] font-semibold leading-snug">
              Update v{update.version} verfügbar
            </span>
            <button
              type="button"
              onClick={onDismiss}
              disabled={installing}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
              aria-label="Update-Hinweis schließen"
            >
              <X className="h-4 w-4" strokeWidth={2.2} />
            </button>
          </div>

          <p
            className="mt-0.5 line-clamp-2 text-[12px] leading-snug"
            style={{ color: "var(--text-secondary)" }}
          >
            {statusText
              ? statusText
              : update.notes
                ? update.notes
                : "Eine neue Version von planer. steht bereit."}
          </p>

          {installing && (
            <div
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
              style={{ background: "var(--bg-subtle)" }}
            >
              <div
                className="h-full rounded-full transition-[width] duration-150"
                style={{
                  width: `${Math.max(4, progress)}%`,
                  background: "var(--accent)",
                }}
              />
            </div>
          )}

          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              disabled={installing}
              onClick={onInstall}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-65"
              style={{ background: "var(--accent)" }}
            >
              {installing ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Lädt… {progress}%
                </>
              ) : (
                <>
                  <Download className="h-3 w-3" />
                  Jetzt installieren
                </>
              )}
            </button>
            {!installing && (
              <button
                type="button"
                onClick={onDismiss}
                className="rounded-lg px-2 py-1.5 text-[11.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{ color: "var(--text-muted)" }}
              >
                Später
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
