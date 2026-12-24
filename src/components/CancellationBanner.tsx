import { AlertCircle, X } from "lucide-react";
import type { CancellationSummary } from "../lib/schedule";

interface CancellationBannerProps {
  notice: CancellationSummary | null;
  onDismiss: () => void;
  onOpenPlan?: () => void;
}

/**
 * Schlanker Einschieber oben rechts (Windows-Toast-Stil) für Unterrichtsausfälle.
 */
export function CancellationBanner({
  notice,
  onDismiss,
  onOpenPlan,
}: CancellationBannerProps) {
  if (!notice) return null;

  return (
    <div
      key={`${notice.dateIso}-${notice.headline}`}
      role="alert"
      aria-live="polite"
      className="animate-top-right-in safe-top-banner fixed right-4 z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-xl border"
      style={{
        background: "var(--bg-surface)",
        borderColor: "var(--warn-border)",
        boxShadow: "var(--shadow-pop)",
      }}
    >
      <div className="flex items-start gap-3 p-3.5">
        <div
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{
            background: "var(--warn-soft)",
            color: "var(--warn)",
          }}
        >
          <AlertCircle className="h-4 w-4" strokeWidth={2} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[13px] font-semibold leading-snug">
              {notice.headline}
            </span>
            <button
              type="button"
              onClick={onDismiss}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
              aria-label="Schließen"
            >
              <X className="h-4 w-4" strokeWidth={2.2} />
            </button>
          </div>
          <p
            className="mt-0.5 text-[12px] leading-snug"
            style={{ color: "var(--text-secondary)" }}
          >
            {notice.detail}
          </p>
          {onOpenPlan && (
            <button
              type="button"
              onClick={() => {
                onOpenPlan();
                onDismiss();
              }}
              className="mt-2 text-[11.5px] font-medium transition-opacity hover:opacity-80"
              style={{ color: "var(--accent)" }}
            >
              Stundenplan öffnen →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
