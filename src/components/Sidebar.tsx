import {
  CalendarClock,
  Cloud,
  GraduationCap,
  LayoutDashboard,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import type { ComponentType } from "react";
import { usePlaner } from "../store/usePlanerStore";
import type { PageId } from "../types/planer";

interface NavItem {
  id: PageId;
  label: string;
  shortLabel: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Übersicht", shortLabel: "Home", icon: LayoutDashboard },
  { id: "planer", label: "Termine & Plan", shortLabel: "Plan", icon: CalendarClock },
  { id: "noten", label: "Noten & Cevex", shortLabel: "Noten", icon: GraduationCap },
  { id: "storage", label: "Cloud Storage", shortLabel: "Cloud", icon: Cloud },
  { id: "settings", label: "Einstellungen", shortLabel: "Setup", icon: Settings },
];

interface SidebarProps {
  activePage: PageId;
  onSelect: (page: PageId) => void;
  warningCount: number;
}

const ROW_HEIGHT = 38;

export function Sidebar({ activePage, onSelect, warningCount }: SidebarProps) {
  const { data, resolvedTheme, updateSetting, showToast } = usePlaner();
  const activeIdx = Math.max(
    0,
    NAV_ITEMS.findIndex((i) => i.id === activePage)
  );

  const missingSetup =
    !data.einstellungen.vp_schulnummer && !data.einstellungen.cevex_url;

  const toggleQuickTheme = () => {
    const next = resolvedTheme === "dark" ? "Light" : "Dark";
    updateSetting("theme_mode", next);
    showToast(`${next}-Mode aktiviert.`);
  };

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className="hidden md:flex md:w-[232px] md:shrink-0 flex-col justify-between border-r select-none"
        style={{
          background: "var(--bg-sidebar)",
          borderColor: "var(--border)",
        }}
      >
        <div className="p-4">
          {/* Brand */}
          <div className="flex items-center justify-between px-2.5 pt-2 pb-5">
            <div>
              <div className="flex items-baseline gap-0.5 text-[22px] font-semibold tracking-[-0.03em] leading-none">
                <span>planer</span>
                <span style={{ color: "var(--accent)" }}>.</span>
              </div>
              <p
                className="mt-1.5 text-[10px] font-semibold tracking-[0.1em] uppercase"
                style={{ color: "var(--text-muted)" }}
              >
                Oberstufe &amp; Fokus
              </p>
            </div>
            <button
              type="button"
              onClick={toggleQuickTheme}
              title={
                resolvedTheme === "dark"
                  ? "Zu Light Mode wechseln"
                  : "Zu Dark Mode wechseln"
              }
              className="flex h-7 w-7 items-center justify-center rounded-md border transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-3.5 w-3.5" strokeWidth={1.8} />
              ) : (
                <Moon className="h-3.5 w-3.5" strokeWidth={1.8} />
              )}
            </button>
          </div>

          {/* Navigation mit butterweichem Sliding-Highlight */}
          <nav aria-label="Hauptnavigation" className="relative space-y-[2px]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-0 right-0 h-[36px] rounded-lg transition-transform duration-280 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                transform: `translate3d(0, ${activeIdx * ROW_HEIGHT}px, 0)`,
                background: "var(--bg-active)",
              }}
            >
              <span
                className="absolute bottom-2 left-0 top-2 w-[2.5px] rounded-full transition-colors duration-200"
                style={{ background: "var(--accent)" }}
              />
            </div>

            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => onSelect(item.id)}
                  className="group relative z-10 flex h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors duration-150"
                  style={{
                    color: isActive
                      ? "var(--text-primary)"
                      : "var(--text-secondary)",
                  }}
                >
                  <Icon
                    className="h-4 w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-[1px]"
                    strokeWidth={isActive ? 2 : 1.75}
                  />
                  <span className="truncate">{item.label}</span>
                  {item.id === "dashboard" && warningCount > 0 && (
                    <span
                      className="ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums"
                      style={{
                        background: "var(--warn-soft)",
                        color: "var(--warn)",
                      }}
                    >
                      {warningCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Kompakte, ruhige Status-Zeile unten links */}
        <div className="px-4 pb-4">
          <button
            type="button"
            onClick={() => onSelect("settings")}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              color: missingSetup ? "var(--warn)" : "var(--text-muted)",
            }}
            title="Verbindungen öffnen"
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{
                background: missingSetup ? "var(--warn)" : "var(--success)",
              }}
            />
            <span className="truncate font-medium">
              {missingSetup ? "Logins einrichten" : "Logins bereit"}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile / Android Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="safe-bottom fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around border-t px-1 pt-1.5 md:hidden"
        style={{
          background: "var(--bg-sidebar)",
          borderColor: "var(--border)",
        }}
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? "page" : undefined}
              onClick={() => onSelect(item.id)}
              className="relative flex flex-col items-center gap-0.5 rounded-lg px-3 py-1.5 text-[10px] font-medium transition-colors"
              style={{
                color: isActive ? "var(--accent)" : "var(--text-muted)",
              }}
            >
              <Icon
                className="h-[18px] w-[18px]"
                strokeWidth={isActive ? 2.1 : 1.7}
              />
              <span>{item.shortLabel}</span>
              {item.id === "dashboard" && warningCount > 0 && (
                <span
                  className="absolute right-2 top-1 h-1.5 w-1.5 rounded-full"
                  style={{ background: "var(--warn)" }}
                />
              )}
            </button>
          );
        })}
      </nav>
    </>
  );
}
