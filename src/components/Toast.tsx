import { usePlaner } from "../store/usePlanerStore";

export function Toast() {
  const { toast } = usePlaner();
  if (!toast) return null;

  const dotColor =
    toast.tone === "success"
      ? "var(--success)"
      : toast.tone === "warn"
        ? "var(--warn)"
        : "var(--accent)";

  return (
    <div
      key={toast.id}
      role="status"
      aria-live="polite"
      className="animate-toast-in pointer-events-none fixed bottom-20 right-4 z-50 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px] font-medium md:bottom-5 md:right-5"
      style={{
        background: "var(--bg-surface)",
        borderColor: "var(--border-strong)",
        boxShadow: "var(--shadow-pop)",
        color: "var(--text-primary)",
      }}
    >
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ background: dotColor }}
      />
      <span>{toast.text}</span>
    </div>
  );
}
