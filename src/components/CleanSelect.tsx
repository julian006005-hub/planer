import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface CleanSelectOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface CleanSelectProps {
  options: CleanSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

export function CleanSelect({
  options,
  value,
  onChange,
  placeholder = "Auswählen…",
  className = "",
}: CleanSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value);

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12.5px] font-medium transition-all duration-150 hover:bg-[var(--bg-hover)]"
        style={{
          background: "var(--bg-subtle)",
          borderColor: open ? "var(--accent-border)" : "var(--border)",
          color: selected ? "var(--text-primary)" : "var(--text-muted)",
        }}
      >
        <span className="truncate">
          {selected ? selected.label : placeholder}
          {selected?.sublabel && (
            <span
              className="ml-1.5 text-[11px] font-normal tabular-nums"
              style={{ color: "var(--text-muted)" }}
            >
              {selected.sublabel}
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open ? "rotate-180" : ""
          }`}
          style={{ color: "var(--text-muted)" }}
        />
      </button>

      {/* Immer gemountet für geschmeidiges Ein- & Ausblenden ohne Sprung */}
      <div
        aria-hidden={!open}
        className={`absolute left-0 right-0 z-[70] mt-1.5 max-h-60 origin-top overflow-y-auto rounded-xl border p-1 transition-all duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          open
            ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
            : "pointer-events-none -translate-y-1.5 scale-[0.98] opacity-0"
        }`}
        style={{
          background: "var(--bg-surface)",
          borderColor: "var(--border-strong)",
          boxShadow: "var(--shadow-pop)",
        }}
      >
        {options.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              tabIndex={open ? 0 : -1}
              onClick={() => {
                onChange(opt.value);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors duration-120 hover:bg-[var(--bg-hover)]"
              style={{
                background: isSelected ? "var(--accent-soft)" : "transparent",
                color: isSelected ? "var(--accent)" : "var(--text-primary)",
              }}
            >
              <div className="min-w-0">
                <div className="truncate text-[12.5px] font-medium">
                  {opt.label}
                </div>
                {opt.sublabel && (
                  <div
                    className="truncate text-[11px] tabular-nums"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {opt.sublabel}
                  </div>
                )}
              </div>
              {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
