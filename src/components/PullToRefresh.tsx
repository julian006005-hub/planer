import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

interface PullToRefreshProps {
  onRefresh: () => Promise<void>;
  children: ReactNode;
  className?: string;
}

const TRIGGER_PX = 58;
const MAX_PULL_PX = 86;

function isScrolledToTop(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.documentElement) {
    // Keine Pull-to-Refresh-Geste innerhalb von fixierten Drawern/Overlays oder Slidern
    const style = window.getComputedStyle(el);
    if (style.position === "fixed") return false;
    if (el.getAttribute("role") === "slider" || el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      return false;
    }
    if (
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      el.scrollHeight > el.clientHeight + 2 &&
      el.scrollTop > 1
    ) {
      return false;
    }
    el = el.parentElement;
  }
  return window.scrollY <= 1;
}

/**
 * Leichtgewichtiges Pull-to-Refresh (Notion/Linear-Stil) für Touch-Geräte (Android).
 * Aktiviert sich ausschließlich, wenn der jeweilige Bereich ganz oben ist.
 */
export function PullToRefresh({
  onRefresh,
  children,
  className = "",
}: PullToRefreshProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const [pullDist, setPullDist] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshingRef = useRef(refreshing);
  refreshingRef.current = refreshing;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let currentPull = 0;

    const handleTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (!isScrolledToTop(e.target)) {
        startYRef.current = null;
        return;
      }
      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      pullingRef.current = false;
      currentPull = 0;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (refreshingRef.current || startYRef.current === null || startXRef.current === null) {
        return;
      }
      if (e.touches.length !== 1) {
        startYRef.current = null;
        pullingRef.current = false;
        currentPull = 0;
        setPullDist(0);
        return;
      }

      const dy = e.touches[0].clientY - startYRef.current;
      const dx = Math.abs(e.touches[0].clientX - startXRef.current);

      if (!pullingRef.current) {
        if (dy < 8 || dx > dy) {
          if (dy < -6 || dx > 14) {
            startYRef.current = null;
          }
          return;
        }
        pullingRef.current = true;
      }

      if (dy <= 0) {
        currentPull = 0;
        setPullDist(0);
        return;
      }

      currentPull = Math.min(MAX_PULL_PX, Math.round(dy * 0.48));
      setPullDist(currentPull);
      if (currentPull > 6 && e.cancelable) {
        e.preventDefault();
      }
    };

    const handleTouchEnd = () => {
      if (startYRef.current === null && !pullingRef.current) return;
      const triggered = pullingRef.current && currentPull >= TRIGGER_PX;
      startYRef.current = null;
      startXRef.current = null;
      pullingRef.current = false;

      if (triggered && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        setPullDist(46);
        const startedAt = Date.now();
        Promise.resolve(onRefreshRef.current())
          .catch(() => {})
          .finally(() => {
            const elapsed = Date.now() - startedAt;
            const wait = Math.max(0, 500 - elapsed);
            window.setTimeout(() => {
              refreshingRef.current = false;
              setRefreshing(false);
              setPullDist(0);
            }, wait);
          });
      } else {
        setPullDist(0);
      }
      currentPull = 0;
    };

    el.addEventListener("touchstart", handleTouchStart, { passive: true });
    el.addEventListener("touchmove", handleTouchMove, { passive: false });
    el.addEventListener("touchend", handleTouchEnd, { passive: true });
    el.addEventListener("touchcancel", handleTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("touchstart", handleTouchStart);
      el.removeEventListener("touchmove", handleTouchMove);
      el.removeEventListener("touchend", handleTouchEnd);
      el.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, []);

  const visible = pullDist > 6 || refreshing;
  const ready = pullDist >= TRIGGER_PX;
  const rotation = Math.min(260, Math.round((pullDist / TRIGGER_PX) * 180));

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {/* Schwebende Minimal-Pill oben mittig */}
      <div
        aria-hidden={!visible}
        className="pointer-events-none fixed left-1/2 z-40 flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11.5px] font-medium transition-opacity duration-150"
        style={{
          top: "calc(var(--safe-top) + 10px)",
          transform: `translate3d(-50%, ${visible ? Math.min(26, pullDist * 0.38) : -18}px, 0)`,
          opacity: visible ? 1 : 0,
          background: "var(--bg-surface)",
          borderColor: ready || refreshing ? "var(--accent-border)" : "var(--border-strong)",
          color: ready || refreshing ? "var(--accent)" : "var(--text-secondary)",
          boxShadow: "var(--shadow-pop)",
        }}
      >
        {refreshing ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Aktualisiert…
          </>
        ) : (
          <>
            <RefreshCw
              className="h-3.5 w-3.5 transition-transform duration-75"
              style={{ transform: `rotate(${rotation}deg)` }}
            />
            {ready ? "Loslassen zum Aktualisieren" : "Ziehen zum Aktualisieren"}
          </>
        )}
      </div>

      {children}
    </div>
  );
}
