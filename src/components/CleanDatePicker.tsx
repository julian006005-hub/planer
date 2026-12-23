import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  MONTHS_DE,
  WEEKDAYS_SHORT_DE,
  buildMonthGrid,
  fromIsoDate,
  toIsoDate,
} from "../lib/schedule";
import { formatShortDate } from "../lib/scoring";

interface CleanDatePickerProps {
  startDate: string; // YYYY-MM-DD
  endDate: string; // "" oder YYYY-MM-DD
  onChange: (start: string, end: string) => void;
  placement?: "bottom" | "top";
}

/**
 * Cleanes, theme-angepasstes In-App-Datums-Popup (kein weißes Windows-Standard-Popup!).
 * Unterstützt sowohl Einzeldatum (1 Klick) als auch Zeitraum (Ziehen oder 2. Klick).
 */
export function CleanDatePicker({
  startDate,
  endDate,
  onChange,
  placement = "bottom",
}: CleanDatePickerProps) {
  const [open, setOpen] = useState(false);
  const initial = fromIsoDate(startDate);
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const [dragStartIso, setDragStartIso] = useState<string | null>(null);
  const [dragCurrIso, setDragCurrIso] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const d = fromIsoDate(startDate);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }, [open, startDate]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onUp = () => {
      if (dragStartIso && dragCurrIso) {
        const [a, b] =
          dragStartIso <= dragCurrIso
            ? [dragStartIso, dragCurrIso]
            : [dragCurrIso, dragStartIso];
        onChange(a, a === b ? "" : b);
        setDragStartIso(null);
        setDragCurrIso(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onUp);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onUp);
    };
  }, [open, dragStartIso, dragCurrIso, onChange]);

  const cells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const todayIso = toIsoDate(new Date());

  const activeStart =
    dragStartIso && dragCurrIso
      ? dragStartIso <= dragCurrIso
        ? dragStartIso
        : dragCurrIso
      : startDate;
  const activeEnd =
    dragStartIso && dragCurrIso
      ? dragStartIso <= dragCurrIso
        ? dragCurrIso
        : dragStartIso
      : endDate && endDate > startDate
        ? endDate
        : startDate;

  const displayLabel =
    endDate && endDate > startDate
      ? `${formatShortDate(startDate)} – ${formatShortDate(endDate)}`
      : formatShortDate(startDate);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  return (
    <div ref={rootRef} className="relative">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex flex-1 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] font-medium tabular-nums transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            background: "var(--bg-subtle)",
            borderColor: open ? "var(--accent-border)" : "var(--border)",
            color: "var(--text-primary)",
          }}
        >
          <span>{displayLabel}</span>
          <CalendarDays
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: "var(--text-muted)" }}
          />
        </button>

        {endDate && endDate > startDate && (
          <button
            type="button"
            onClick={() => onChange(startDate, "")}
            title="Zeitraum auf einzelnen Tag zurücksetzen"
            className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              background: "var(--bg-subtle)",
              borderColor: "var(--border)",
              color: "var(--text-muted)",
            }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          className={`animate-slide-up-soft absolute left-0 right-0 z-50 min-w-[240px] rounded-xl border p-3 select-none ${
            placement === "top" ? "bottom-full mb-1.5" : "mt-1.5"
          }`}
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-secondary)" }}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-[12.5px] font-semibold">
              {MONTHS_DE[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-secondary)" }}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 gap-0.5">
            {WEEKDAYS_SHORT_DE.map((wd) => (
              <div
                key={wd}
                className="py-1 text-center text-[10px] font-semibold uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const isEdge =
                cell.iso === activeStart || cell.iso === activeEnd;
              const inRange =
                cell.iso > activeStart && cell.iso < activeEnd;
              const isToday = cell.iso === todayIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onMouseDown={() => {
                    setDragStartIso(cell.iso);
                    setDragCurrIso(cell.iso);
                  }}
                  onMouseEnter={() => {
                    if (dragStartIso) setDragCurrIso(cell.iso);
                  }}
                  className="flex h-7 items-center justify-center rounded-md text-[11.5px] tabular-nums transition-colors"
                  style={{
                    background: isEdge
                      ? "var(--accent)"
                      : inRange
                        ? "var(--accent-soft)"
                        : isToday
                          ? "var(--bg-subtle)"
                          : "transparent",
                    color: isEdge
                      ? "#fff"
                      : inRange
                        ? "var(--accent)"
                        : cell.inMonth
                          ? "var(--text-primary)"
                          : "var(--text-muted)",
                    fontWeight: isEdge || isToday ? 600 : 400,
                    opacity: cell.inMonth || isEdge || inRange ? 1 : 0.45,
                  }}
                >
                  {cell.date.getDate()}
                </button>
              );
            })}
          </div>

          <div
            className="mt-2 flex items-center justify-between border-t pt-2 text-[10.5px]"
            style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
          >
            <span>Klicken oder Von–Bis ziehen</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded px-2 py-0.5 font-semibold"
              style={{ color: "var(--accent)" }}
            >
              Fertig
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
