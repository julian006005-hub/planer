import { Clock } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

interface CleanTimePickerProps {
  value: string; // "HH:MM"
  onChange: (value: string) => void;
  className?: string;
  align?: "left" | "right";
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

/**
 * Cleanes, theme-angepasstes In-App-Uhrzeit-Popover (kein hässliches Windows-<input type="time">-Popup!).
 * Scrollt beim Öffnen automatisch zur aktuell eingestellten Stunde & Minute.
 */
export function CleanTimePicker({
  value,
  onChange,
  className = "",
  align = "left",
}: CleanTimePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeHourRef = useRef<HTMLButtonElement>(null);
  const activeMinRef = useRef<HTMLButtonElement>(null);

  const [currHour, currMin] = useMemo(() => {
    const m = /^(\d{1,2}):(\d{2})$/.exec((value || "09:00").trim());
    if (!m) return ["09", "00"];
    return [m[1].padStart(2, "0"), m[2].padStart(2, "0")];
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      activeHourRef.current?.scrollIntoView({ block: "center" });
      activeMinRef.current?.scrollIntoView({ block: "center" });
    });
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectHour = (h: string) => {
    onChange(`${h}:${currMin}`);
  };

  const selectMinute = (min: string) => {
    onChange(`${currHour}:${min}`);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] font-medium tabular-nums transition-colors hover:bg-[var(--bg-hover)]"
        style={{
          background: "var(--bg-subtle)",
          borderColor: open ? "var(--accent-border)" : "var(--border)",
          color: "var(--text-primary)",
        }}
      >
        <span>{`${currHour}:${currMin}`}</span>
        <Clock
          className="h-3.5 w-3.5 shrink-0"
          style={{ color: "var(--text-muted)" }}
        />
      </button>

      {open && (
        <div
          className={`animate-slide-up-soft absolute z-50 mt-1.5 w-[184px] overflow-hidden rounded-xl border p-2 select-none ${
            align === "right" ? "right-0" : "left-0"
          }`}
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <div
            className="mb-1.5 grid grid-cols-2 gap-1 text-center text-[10px] font-semibold tracking-[0.04em] uppercase"
            style={{ color: "var(--text-muted)" }}
          >
            <span>Std</span>
            <span>Min</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div className="max-h-44 space-y-0.5 overflow-y-auto pr-0.5">
              {HOURS.map((h) => {
                const active = h === currHour;
                return (
                  <button
                    key={h}
                    ref={active ? activeHourRef : null}
                    type="button"
                    onClick={() => selectHour(h)}
                    className="flex w-full items-center justify-center rounded-md py-1 text-[12px] font-medium tabular-nums transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: active ? "var(--accent)" : "transparent",
                      color: active ? "#fff" : "var(--text-primary)",
                    }}
                  >
                    {h}
                  </button>
                );
              })}
            </div>

            <div className="max-h-44 space-y-0.5 overflow-y-auto pr-0.5">
              {MINUTES.map((m) => {
                const active = m === currMin;
                return (
                  <button
                    key={m}
                    ref={active ? activeMinRef : null}
                    type="button"
                    onClick={() => selectMinute(m)}
                    className="flex w-full items-center justify-center rounded-md py-1 text-[12px] font-medium tabular-nums transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      background: active ? "var(--accent-soft)" : "transparent",
                      color: active ? "var(--accent)" : "var(--text-primary)",
                    }}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
