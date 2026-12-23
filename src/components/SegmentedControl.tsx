import type { ComponentType } from "react";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ComponentType<{ className?: string; strokeWidth?: number }>;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
}: SegmentedControlProps<T>) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  const count = options.length;
  const paddingPx = size === "sm" ? 3 : 4;

  return (
    <div
      role="tablist"
      className="relative inline-grid max-w-full items-center rounded-xl border select-none"
      style={{
        gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`,
        padding: `${paddingPx}px`,
        background: "var(--bg-subtle)",
        borderColor: "var(--border)",
      }}
    >
      {/* Geschmeidiger Sliding-Indicator */}
      <div
        aria-hidden="true"
        className="pointer-events-none rounded-lg transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          position: "absolute",
          top: `${paddingPx}px`,
          bottom: `${paddingPx}px`,
          left: `${paddingPx}px`,
          width: `calc((100% - ${paddingPx * 2}px) / ${count})`,
          transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
          background: "var(--bg-surface)",
          boxShadow: "var(--shadow-card), 0 0 0 1px var(--border)",
        }}
      />

      {options.map((opt) => {
        const Icon = opt.icon;
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 inline-flex min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg font-medium transition-colors duration-150 sm:gap-1.5 ${
              size === "sm"
                ? "px-2 py-1.5 text-[11px] sm:px-2.5 sm:py-1 sm:text-[11.5px]"
                : "px-2 py-2 text-[11px] sm:px-3.5 sm:py-1.5 sm:text-[12.5px]"
            }`}
            style={{
              color: active ? "var(--text-primary)" : "var(--text-secondary)",
            }}
          >
            {Icon && (
              <Icon
                className={size === "sm" ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"}
                strokeWidth={active ? 2 : 1.7}
              />
            )}
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
