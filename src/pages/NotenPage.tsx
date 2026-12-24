import {
  ArrowLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CleanDatePicker } from "../components/CleanDatePicker";
import { CleanSelect } from "../components/CleanSelect";
import { CleanTimePicker } from "../components/CleanTimePicker";
import { SegmentedControl } from "../components/SegmentedControl";
import { registerBackHandler } from "../lib/backStack";
import { syncCevexNow } from "../lib/liveSync";
import {
  computeTargetRecommendation,
  formatCompactDate,
  formatShortDate,
  getSubjectSummaries,
  isKlausurEntry,
  parseCevexText,
} from "../lib/scoring";
import { usePlaner } from "../store/usePlanerStore";
import type { NoteEntry } from "../types/planer";

interface NotenPageProps {
  initialSubject?: string | null;
  onClearInitialSubject?: () => void;
}

function SubjectTrendChart({
  notes,
  fach,
  warnLine,
  targetLine,
  onChangeTarget,
}: {
  notes: NoteEntry[];
  fach: string;
  warnLine: number;
  targetLine: number | null;
  onChangeTarget: (val: number | null) => void;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [period, setPeriod] = useState<"halbjahr" | "endjahr">("halbjahr");

  const targetActive = targetLine !== null;
  const targetVal = targetLine ?? 11;

  const recommendation = useMemo(() => {
    if (!targetActive) return null;
    return computeTargetRecommendation(notes, fach, targetVal, period);
  }, [notes, fach, targetActive, targetVal, period]);

  if (notes.length < 2) {
    return (
      <div
        className="flex h-[170px] items-center justify-center rounded-xl border text-[12.5px]"
        style={{
          background: "var(--bg-app)",
          borderColor: "var(--border)",
          color: "var(--text-muted)",
        }}
      >
        Mindestens 2 Noten nötig, um den Verlauf anzuzeigen.
      </div>
    );
  }

  const width = 560;
  const height = 185;
  const padL = 32;
  const padR = 20;
  const padT = 22;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const points = notes.map((n, i) => {
    const x = padL + (plotW * i) / Math.max(1, notes.length - 1);
    const y = padT + plotH * (1 - Math.max(0, Math.min(15, n.punkte)) / 15);
    return { x, y, note: n, isKlausur: isKlausurEntry(n) };
  });

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const warnY = padT + plotH * (1 - Math.max(0, Math.min(15, warnLine)) / 15);
  const targetY =
    targetActive
      ? padT + plotH * (1 - Math.max(0, Math.min(15, targetVal)) / 15)
      : null;
  const hovered = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div
      className="relative rounded-xl border p-3"
      style={{
        background: "var(--bg-app)",
        borderColor: "var(--border)",
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[180px] w-full overflow-visible"
        role="img"
        aria-label="Notenverlauf"
      >
        <defs>
          <linearGradient id="noteAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Rasterlinien 0, 5, 10, 15 */}
        {[0, 5, 10, 15].map((tick) => {
          const y = padT + plotH * (1 - tick / 15);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={tick === 0 ? undefined : "3 4"}
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="var(--text-muted)"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Persönliche Warnschwelle */}
        <line
          x1={padL}
          y1={warnY}
          x2={width - padR}
          y2={warnY}
          stroke="var(--warn)"
          strokeOpacity="0.55"
          strokeDasharray="4 4"
        />

        {/* Eigene Ziel-Linie (gestrichelt) */}
        {targetY !== null && (
          <g>
            <line
              x1={padL}
              y1={targetY}
              x2={width - padR}
              y2={targetY}
              stroke="var(--success)"
              strokeWidth="1.5"
              strokeOpacity="0.85"
              strokeDasharray="5 4"
            />
            <text
              x={width - padR}
              y={targetY - 5}
              textAnchor="end"
              fontSize="9.5"
              fontWeight="600"
              fill="var(--success)"
            >
              Ziel {targetVal} Pkt
            </text>
          </g>
        )}

        {/* Fläche & Linie */}
        <path d={areaPath} fill="url(#noteAreaGrad)" />
        <path
          d={linePath}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Datenpunkte */}
        {points.map((p, idx) => {
          const dotColor = p.isKlausur ? "var(--highlight)" : "var(--accent)";
          const active = hoveredIdx === idx;
          return (
            <g
              key={p.note.id}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <circle cx={p.x} cy={p.y} r="14" fill="transparent" />
              <circle
                cx={p.x}
                cy={p.y}
                r={active ? 6 : p.isKlausur ? 5 : 4}
                fill={dotColor}
                stroke="var(--bg-app)"
                strokeWidth="2"
              />
              <text
                x={p.x}
                y={p.y - 10}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="600"
                fill={dotColor}
              >
                {p.note.punkte}
              </text>
              <text
                x={p.x}
                y={height - 8}
                textAnchor="middle"
                fontSize="9.5"
                fill="var(--text-muted)"
              >
                {formatCompactDate(p.note.datum)}
              </text>
            </g>
          );
        })}
      </svg>

      {hovered && (
        <div
          className="animate-fade-in pointer-events-none absolute right-3 top-2.5 rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "var(--shadow-card)",
          }}
        >
          <span className="font-semibold tabular-nums">
            {hovered.note.punkte} Pkt
          </span>
          <span style={{ color: "var(--text-muted)" }}>
            {" "}
            · {formatShortDate(hovered.note.datum)}
            {hovered.note.bemerkung ? ` · ${hovered.note.bemerkung}` : ""}
          </span>
        </div>
      )}

      {/* Ruhige, nicht-springende Legende & Ziel-Steuerung */}
      <div
        className="mt-2 flex flex-col gap-2 border-t px-1 pt-2 text-[10.5px] sm:flex-row sm:items-center sm:justify-between"
        style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
      >
        <div className="flex shrink-0 items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: "var(--accent)" }}
            />
            Sonstige
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: "var(--highlight)" }}
            />
            Klausur
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-[1.5px] w-3 border-t border-dashed"
              style={{ borderColor: "var(--warn)" }}
            />
            Limit ({warnLine.toFixed(1)})
          </span>
        </div>

        {/* Ziel-Linie fest positioniert (feste Breite verhindert Zeilensprung!) */}
        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeTarget(targetActive ? null : 11)}
            className="inline-flex min-w-[82px] items-center justify-center rounded-md border px-2 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: targetActive
                ? "color-mix(in srgb, var(--success) 38%, transparent)"
                : "var(--border)",
              background: targetActive ? "var(--success-soft)" : "transparent",
              color: targetActive ? "var(--success)" : "var(--text-muted)",
            }}
          >
            {targetActive ? `Ziel: ${targetVal} Pkt` : "+ Ziellinie"}
          </button>
          {targetActive && (
            <input
              type="range"
              min={1}
              max={15}
              step={1}
              value={targetVal}
              onChange={(e) => onChangeTarget(Number(e.target.value))}
              aria-label="Zielpunkte einstellen"
              className="clean-range w-24 shrink-0"
              style={
                {
                  "--thumb-color": "var(--success)",
                  background: `linear-gradient(to right, var(--success) 0%, var(--success) ${((targetVal - 1) / 14) * 100}%, var(--slider-track) ${((targetVal - 1) / 14) * 100}%, var(--slider-track) 100%)`,
                } as React.CSSProperties
              }
            />
          )}
        </div>
      </div>

      {/* Notenempfehlung mit Halbjahr (,5 ab) vs. Endjahr (,5 auf) */}
      {targetActive && recommendation && (
        <div
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px]"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border)",
          }}
        >
          <div className="min-w-0 flex-1">
            {recommendation.alreadyReached ? (
              <span style={{ color: "var(--success)" }} className="font-medium">
                Ziel ({targetVal} Pkt) bereits erreicht
                <span className="ml-1.5 font-normal" style={{ color: "var(--text-muted)" }}>
                  ({period === "halbjahr" ? "Halbjahr: ,5 abgerundet" : "Endjahr: ,5 aufgerundet"})
                </span>
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                <span className="font-medium" style={{ color: "var(--text-primary)" }}>
                  {recommendation.oneSonstige !== null
                    ? `Nächste Sonstige: mind. ${recommendation.oneSonstige} Pkt`
                    : recommendation.twoSonstige !== null
                      ? `Nächste 2 Sonstige: Ø ${recommendation.twoSonstige} Pkt`
                      : "Mit Sonstigen allein kaum erreichbar"}
                </span>
                {recommendation.oneKlausur !== null && (
                  <span style={{ color: "var(--highlight)" }}>
                    · Klausur: {recommendation.oneKlausur} Pkt
                  </span>
                )}
              </div>
            )}
          </div>

          <div
            className="inline-flex shrink-0 rounded-md border p-[1px] text-[10.5px]"
            style={{
              background: "var(--bg-subtle)",
              borderColor: "var(--border)",
            }}
            title="Rundungsregel bei ,5: Halbjahr schlechter, Endjahr besser"
          >
            <button
              type="button"
              onClick={() => setPeriod("halbjahr")}
              className="rounded px-2 py-0.5 font-medium transition-colors"
              style={{
                background: period === "halbjahr" ? "var(--bg-surface)" : "transparent",
                color: period === "halbjahr" ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              Halbjahr
            </button>
            <button
              type="button"
              onClick={() => setPeriod("endjahr")}
              className="rounded px-2 py-0.5 font-medium transition-colors"
              style={{
                background: period === "endjahr" ? "var(--bg-surface)" : "transparent",
                color: period === "endjahr" ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              Endjahr
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotenPage({
  initialSubject,
  onClearInitialSubject,
}: NotenPageProps) {
  const { data, updateSetting, addNote, addNotesBulk, replaceNotes, updateNote, deleteNote, showToast } =
    usePlaner();
  const {
    warn_notenpunkte,
    cevex_url,
    cevex_user,
    cevex_pass,
    cevex_auto_sync,
    cevex_sync_time,
    cevex_sync_on_open,
    subject_targets,
    saved_connections,
  } = data.einstellungen;
  const rememberLogins = saved_connections?.remember_logins ?? true;

  const summaries = useMemo(
    () => getSubjectSummaries(data.noten, warn_notenpunkte),
    [data.noten, warn_notenpunkte]
  );

  const [selectedSubject, setSelectedSubject] = useState<string | null>(
    () => initialSubject ?? summaries[0]?.fach ?? null
  );
  const [mobileShowDetail, setMobileShowDetail] = useState(
    Boolean(initialSubject)
  );

  const [subjectView, setSubjectView] = useState<"list" | "grid">("list");

  // Quick-Note Form im ausgewählten Fach
  const [newPunkte, setNewPunkte] = useState("");
  const [newTyp, setNewTyp] = useState("Sonstige");
  const [newBemerkung, setNewBemerkung] = useState("");
  const [newDatum, setNewDatum] = useState(
    () => new Date().toISOString().slice(0, 10)
  );

  // Cevex Slide-in Panel (gleiches Fenster)
  const [cevexOpen, setCevexOpen] = useState(false);
  const [cevexTab, setCevexTab] = useState<"auto" | "paste">("auto");
  const [cevexRawText, setCevexRawText] = useState("");
  const [cevexBusy, setCevexBusy] = useState(false);
  const [cevexStatus, setCevexStatus] = useState<{ ok: boolean; text: string } | null>(null);

  // Inline-Bearbeitung für fehlende/eigene Bemerkungen an Einzelnoten
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editingNoteText, setEditingNoteText] = useState("");

  const handleRunCevexSync = async () => {
    setCevexBusy(true);
    setCevexStatus(null);
    const res = await syncCevexNow(cevex_url, cevex_user, cevex_pass ?? "", data.noten);
    setCevexBusy(false);
    setCevexStatus({ ok: res.ok, text: res.message });
    if (res.entries && res.entries.length > 0) {
      // Echte Cevex-Noten ersetzen alte Demo-Daten sauber!
      replaceNotes(res.entries);
    }
    if (res.ok) {
      updateSetting("last_cevex_sync_date", new Date().toISOString().slice(0, 10));
      showToast(res.message, "success");
    } else {
      showToast(res.message, "warn");
    }
  };

  const handleRunCevexSyncRef = useRef(handleRunCevexSync);
  handleRunCevexSyncRef.current = handleRunCevexSync;

  // Pull-to-Refresh in der Noten-Ansicht: startet direkt den Cevex-Sync!
  useEffect(() => {
    const onPullRefresh = (ev: Event) => {
      const detail = (ev as CustomEvent<{ page?: string; register?: (p: Promise<unknown>) => void }>).detail;
      if (detail?.page !== "noten") return;
      const promise = handleRunCevexSyncRef.current();
      detail.register?.(promise);
    };
    window.addEventListener("planer:pull-refresh", onPullRefresh);
    return () => window.removeEventListener("planer:pull-refresh", onPullRefresh);
  }, []);

  useEffect(() => {
    if (initialSubject) {
      setSelectedSubject(initialSubject);
      setMobileShowDetail(true);
      onClearInitialSubject?.();
    }
  }, [initialSubject, onClearInitialSubject]);

  // Android Zurück-Taste: erst Cevex-Panel schließen, dann Fach-Detail → Fächerliste!
  useEffect(() => {
    return registerBackHandler(() => {
      if (cevexOpen) {
        setCevexOpen(false);
        return true;
      }
      if (mobileShowDetail) {
        setMobileShowDetail(false);
        return true;
      }
      return false;
    });
  }, [cevexOpen, mobileShowDetail]);

  const activeSummary = useMemo(
    () => summaries.find((s) => s.fach === selectedSubject) ?? summaries[0] ?? null,
    [summaries, selectedSubject]
  );

  const activeNotesAsc = useMemo(() => {
    if (!activeSummary) return [];
    return data.noten
      .filter((n) => n.fach.toLowerCase() === activeSummary.fach.toLowerCase())
      .sort((a, b) => a.datum.localeCompare(b.datum));
  }, [data.noten, activeSummary]);

  const activeNotesDesc = useMemo(
    () => [...activeNotesAsc].reverse(),
    [activeNotesAsc]
  );

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSummary) return;
    const val = Number(newPunkte.replace(",", "."));
    if (!Number.isFinite(val) || val < 0 || val > 15) {
      showToast("Bitte Punkte zwischen 0 und 15 eingeben.", "warn");
      return;
    }

    addNote({
      fach: activeSummary.fach,
      punkte: val,
      gewichtung: 1,
      typ: newTyp,
      bemerkung: newBemerkung.trim(),
      datum: newDatum,
      quelle: "Lokal",
    });
    setNewPunkte("");
    setNewBemerkung("");
    showToast(`${val} Pkt in ${activeSummary.fach} gespeichert.`, "success");
  };

  const handleCevexImport = () => {
    const { entries, klausuren } = parseCevexText(cevexRawText, data.noten);
    if (entries.length === 0) {
      showToast(
        "Keine neuen Noten erkannt. Format: Fachzeile + Tab-getrennte Datum/Punkte.",
        "warn"
      );
      return;
    }
    addNotesBulk(entries);
    setCevexRawText("");
    setCevexOpen(false);
    showToast(
      `${entries.length} neue Note(n) (${klausuren} Klausur(en)) importiert.`,
      "success"
    );
  };

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="animate-page-enter mx-auto w-full max-w-[1440px] px-5 pt-6 pb-24 md:px-8 xl:px-12 md:pt-8 md:pb-12">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] md:text-[26px]">
              Noten &amp; Cevex
            </h1>
            <p
              className="mt-0.5 text-[13.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              Alle Fächer, Einzelnoten und Verläufe direkt in einer Ansicht.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCevexOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              color: "var(--text-primary)",
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
            Cevex Sync
          </button>
        </header>

        {/* Master-Detail Layout (items-start verhindert leeres Dehnen der linken Liste!) */}
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
          {/* Links: Fächer-Liste oder Karten (min-w-0 verhindert Breiten-Zucken!) */}
          <section
            className={`min-w-0 rounded-xl border lg:sticky lg:top-6 lg:col-span-5 ${
              mobileShowDetail ? "hidden lg:block" : "block"
            }`}
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            <div
              className="flex items-center justify-between border-b px-4 py-2.5 text-[12.5px] font-semibold"
              style={{
                borderColor: "var(--border)",
                color: "var(--text-secondary)",
              }}
            >
              <span>Fächer ({summaries.length})</span>
              <div
                className="inline-flex rounded-lg border p-0.5"
                style={{
                  background: "var(--bg-subtle)",
                  borderColor: "var(--border)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setSubjectView("list")}
                  title="Listenansicht"
                  className="rounded-md p-1 transition-colors"
                  style={{
                    background: subjectView === "list" ? "var(--bg-surface)" : "transparent",
                    color: subjectView === "list" ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSubjectView("grid")}
                  title="Kartenansicht"
                  className="rounded-md p-1 transition-colors"
                  style={{
                    background: subjectView === "grid" ? "var(--bg-surface)" : "transparent",
                    color: subjectView === "grid" ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {subjectView === "grid" ? (
              <div className="grid grid-cols-2 gap-2 p-2.5">
                {summaries.map((s) => {
                  const isSelected = activeSummary?.fach === s.fach;
                  const barColor = s.critical ? "var(--warn)" : "var(--accent)";
                  const pct = Math.max(0, Math.min(100, (s.average / 15) * 100));
                  return (
                    <button
                      key={s.fach}
                      type="button"
                      onClick={() => {
                        setSelectedSubject(s.fach);
                        setMobileShowDetail(true);
                      }}
                      className="flex flex-col rounded-lg border p-3 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                      style={{
                        background: isSelected ? "var(--accent-soft)" : "var(--bg-app)",
                        borderColor: isSelected ? "var(--accent-border)" : "var(--border)",
                      }}
                    >
                      <span className="truncate text-[12.5px] font-semibold">
                        {s.fach}
                      </span>
                      <div className="mt-2 flex items-baseline justify-between gap-1 tabular-nums">
                        <span
                          className="text-[15.5px] font-semibold leading-none"
                          style={{ color: s.critical ? "var(--warn)" : "var(--text-primary)" }}
                        >
                          Ø {s.average.toFixed(1)} Pkt
                        </span>
                        <span
                          className="text-[10.5px]"
                          style={{ color: "var(--text-muted)" }}
                        >
                          Note {s.note.toFixed(1).replace(".", ",")}
                        </span>
                      </div>
                      <div
                        className="mt-2 h-1 w-full overflow-hidden rounded-full"
                        style={{ background: "var(--bg-hover)" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pct}%`, background: barColor }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="hairline-list">
              {summaries.map((s) => {
                const isSelected = activeSummary?.fach === s.fach;
                const barColor = s.critical ? "var(--warn)" : "var(--accent)";
                const pct = Math.max(0, Math.min(100, (s.average / 15) * 100));

                return (
                  <button
                    key={s.fach}
                    type="button"
                    onClick={() => {
                      setSelectedSubject(s.fach);
                      setMobileShowDetail(true);
                    }}
                    className="group relative flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                    style={{
                      background: isSelected
                        ? "var(--bg-subtle)"
                        : "transparent",
                    }}
                  >
                    {isSelected && (
                      <span
                        className="absolute bottom-2 left-0 top-2 w-[2.5px] rounded-full"
                        style={{ background: "var(--accent)" }}
                      />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13.5px] font-medium">
                          {s.fach}
                        </span>
                        <span
                          className="shrink-0 text-[13px] font-semibold tabular-nums"
                          style={{
                            color: s.critical
                              ? "var(--warn)"
                              : "var(--text-primary)",
                          }}
                        >
                          Ø {s.average.toFixed(1)} Pkt
                        </span>
                      </div>

                      <div className="mt-2 flex items-center gap-2.5">
                        <div
                          className="h-1.5 flex-1 overflow-hidden rounded-full"
                          style={{ background: "var(--bg-hover)" }}
                        >
                          <div
                            className="h-full rounded-full transition-[width] duration-300"
                            style={{ width: `${pct}%`, background: barColor }}
                          />
                        </div>
                        <span
                          className="text-[11px] tabular-nums"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {s.count} Eintr.
                        </span>
                        {s.trend !== null && s.trend !== 0 && (
                          <span
                            className="inline-flex items-center text-[11px]"
                            style={{
                              color:
                                s.trend > 0 ? "var(--success)" : "var(--warn)",
                            }}
                          >
                            {s.trend > 0 ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : (
                              <TrendingDown className="h-3 w-3" />
                            )}
                          </span>
                        )}
                      </div>
                    </div>

                    <ChevronRight
                      className="h-4 w-4 shrink-0 opacity-40 transition-transform group-hover:translate-x-0.5 group-hover:opacity-80"
                      style={{ color: "var(--text-muted)" }}
                    />
                  </button>
                );
              })}
            </div>
            )}
          </section>

          {/* Rechts: Fach-Detail & Verlauf direkt im selben Fenster (min-w-0 verhindert Zucken!) */}
          <section
            key={activeSummary?.fach ?? "empty"}
            className={`animate-slide-in-right min-w-0 rounded-xl border p-5 lg:col-span-7 ${
              mobileShowDetail ? "block" : "hidden lg:block"
            }`}
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            {activeSummary ? (
              <div className="space-y-5">
                {/* Mobile Zurück */}
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium lg:hidden"
                  style={{ color: "var(--accent)" }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Alle Fächer
                </button>

                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-[20px] font-semibold tracking-[-0.02em]">
                      {activeSummary.fach}
                    </h2>
                    <p
                      className="mt-0.5 text-[12.5px] tabular-nums"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Note {activeSummary.note.toFixed(1).replace(".", ",")}
                    </p>
                  </div>

                  <div className="text-right">
                    <div
                      className="text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums"
                      style={{
                        color: activeSummary.critical
                          ? "var(--warn)"
                          : "var(--text-primary)",
                      }}
                    >
                      <span
                        className="mr-1.5 text-[16px] font-medium"
                        style={{ color: "var(--text-muted)" }}
                      >
                        Ø
                      </span>
                      {activeSummary.average.toFixed(1)}
                      <span
                        className="ml-1 text-[13px] font-medium"
                        style={{ color: "var(--text-muted)" }}
                      >
                        Pkt
                      </span>
                    </div>
                  </div>
                </div>

                {/* SVG Verlaufs-Graph mit gestrichelter Ziel-Linie & Empfehlung */}
                <SubjectTrendChart
                  notes={activeNotesAsc}
                  fach={activeSummary.fach}
                  warnLine={warn_notenpunkte}
                  targetLine={subject_targets?.[activeSummary.fach] ?? null}
                  onChangeTarget={(val) => {
                    const nextTargets = { ...(subject_targets ?? {}) };
                    if (val === null) {
                      delete nextTargets[activeSummary.fach];
                    } else {
                      nextTargets[activeSummary.fach] = val;
                    }
                    updateSetting("subject_targets", nextTargets);
                  }}
                />

                {/* Einzelnoten */}
                <div>
                  <h3 className="mb-2 text-[13px] font-semibold">
                    Einzelnoten ({activeNotesDesc.length})
                  </h3>

                  <div
                    className="hairline-list overflow-hidden rounded-xl border"
                    style={{
                      background: "var(--bg-app)",
                      borderColor: "var(--border)",
                    }}
                  >
                    {activeNotesDesc.map((n) => {
                      const isK = isKlausurEntry(n);
                      const isLow = n.punkte < warn_notenpunkte;
                      return (
                        <div
                          key={n.id}
                          className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <span
                            className="w-[78px] shrink-0 text-[12px] font-medium tabular-nums"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            {formatShortDate(n.datum)}
                          </span>

                          <div className="min-w-0 flex-1">
                            {editingNoteId === n.id ? (
                              <input
                                type="text"
                                autoFocus
                                placeholder="z. B. Test, Vortrag, LK…"
                                value={editingNoteText}
                                onChange={(e) => setEditingNoteText(e.target.value)}
                                onBlur={() => {
                                  updateNote({ ...n, bemerkung: editingNoteText.trim() });
                                  setEditingNoteId(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    updateNote({ ...n, bemerkung: editingNoteText.trim() });
                                    setEditingNoteId(null);
                                    showToast("Beschreibung gespeichert.", "success");
                                  } else if (e.key === "Escape") {
                                    setEditingNoteId(null);
                                  }
                                }}
                                className="w-full rounded-md border px-2 py-0.5 text-[12.5px] outline-none focus:border-[var(--accent)]"
                                style={{
                                  background: "var(--bg-surface)",
                                  borderColor: "var(--accent-border)",
                                  color: "var(--text-primary)",
                                }}
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(n.id);
                                  setEditingNoteText(n.bemerkung ?? "");
                                }}
                                title="Klicken zum Bearbeiten"
                                className="block w-full truncate text-left text-[13px] font-medium transition-opacity hover:opacity-75"
                                style={{
                                  color: n.bemerkung
                                    ? "var(--text-primary)"
                                    : "var(--text-muted)",
                                }}
                              >
                                {n.bemerkung || "Beschreibung hinzufügen…"}
                              </button>
                            )}
                            <div className="mt-0.5 text-[11px]">
                              <span
                                style={{
                                  color: isK
                                    ? "var(--highlight)"
                                    : "var(--text-muted)",
                                }}
                              >
                                {isK ? "Klausur" : "Sonstige"}
                              </span>
                            </div>
                          </div>

                          <span
                            className="w-12 shrink-0 text-right text-[14px] font-semibold tabular-nums"
                            style={{
                              color: isLow ? "var(--warn)" : "var(--success)",
                            }}
                          >
                            {n.punkte}
                          </span>

                          <button
                            type="button"
                            onClick={() => {
                              deleteNote(n.id);
                              showToast("Note entfernt.");
                            }}
                            className="rounded-md p-1 transition-colors hover:bg-[var(--warn-soft)]"
                            style={{ color: "var(--text-muted)" }}
                            title="Löschen"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Inline neue Note hinzufügen */}
                <form
                  onSubmit={handleAddNote}
                  className="grid grid-cols-2 gap-2 rounded-xl border p-3 sm:grid-cols-12"
                  style={{
                    background: "var(--bg-app)",
                    borderColor: "var(--border)",
                  }}
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Punkte (0–15)"
                    value={newPunkte}
                    onChange={(e) => setNewPunkte(e.target.value)}
                    className="col-span-1 rounded-lg border px-2.5 py-2 text-[12.5px] tabular-nums outline-none focus:border-[var(--accent)] sm:col-span-3"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <div className="col-span-1 sm:col-span-4">
                    <CleanSelect
                      value={newTyp}
                      options={[
                        { value: "Sonstige", label: "Sonstige" },
                        { value: "Klausur", label: "Klausur" },
                      ]}
                      onChange={setNewTyp}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-5">
                    <CleanDatePicker
                      startDate={newDatum}
                      endDate=""
                      placement="top"
                      onChange={(start) => setNewDatum(start)}
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Beschreibung (z. B. Test, Referat)"
                    value={newBemerkung}
                    onChange={(e) => setNewBemerkung(e.target.value)}
                    className="col-span-2 rounded-lg border px-2.5 py-2 text-[12.5px] outline-none focus:border-[var(--accent)] sm:col-span-8"
                    style={{
                      background: "var(--bg-surface)",
                      borderColor: "var(--border)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <div className="col-span-2 flex justify-end sm:col-span-4">
                    <button
                      type="submit"
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90"
                      style={{ background: "var(--accent)" }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Hinzufügen
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div
                className="py-16 text-center text-[13px]"
                style={{ color: "var(--text-muted)" }}
              >
                Wähle links ein Fach aus oder importiere deine Noten über Cevex
                Sync.
              </div>
            )}
          </section>
        </div>
      </div>

      {/* === CEVEX SLIDE-IN PANEL === */}
      {cevexOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="animate-fade-in absolute inset-0 bg-black/35"
            onClick={() => setCevexOpen(false)}
          />
          <aside
            className="animate-slide-in-right relative flex h-full w-full max-w-[440px] flex-col border-l"
            style={{
              background: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-pop)",
              paddingBottom: "var(--safe-bottom)",
            }}
          >
            {/* Extra Leiste oben für Android-Statusleiste */}
            <div
              aria-hidden="true"
              className="shrink-0 md:hidden"
              style={{
                height: "var(--safe-top)",
                background: "var(--bg-surface)",
                borderBottom: "1px solid var(--border)",
              }}
            />
            <div
              className="flex items-center justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: "var(--border)" }}
            >
              <div>
                <h2 className="text-[16px] font-semibold">
                  Cevex Synchronisation
                </h2>
                <p
                  className="text-[12px]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Ohne Playwright – leichtgewichtig per HTTP oder Text-Import.
                </p>
              </div>
              <button
                type="button"
                aria-label="Schließen"
                onClick={() => setCevexOpen(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors hover:bg-[var(--bg-hover)] md:h-9 md:w-9"
                style={{
                  background: "var(--bg-subtle)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                <X className="h-5 w-5" strokeWidth={2.2} />
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
              <SegmentedControl
                size="sm"
                options={[
                  { value: "auto" as const, label: "Auto-Sync" },
                  { value: "paste" as const, label: "Text-Import" },
                ]}
                value={cevexTab}
                onChange={setCevexTab}
              />

              {cevexTab === "auto" ? (
                <div className="space-y-3">
                  <div>
                    <label
                      className="mb-1 block text-[11.5px] font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Cevex URL
                    </label>
                    <input
                      type="url"
                      placeholder="https://homeinfopoint.de/..."
                      value={cevex_url}
                      onChange={(e) =>
                        updateSetting("cevex_url", e.target.value)
                      }
                      className="w-full rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                      style={{
                        background: "var(--bg-subtle)",
                        borderColor: "var(--border)",
                        color: "var(--text-primary)",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      className="mb-1 block text-[11.5px] font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Benutzername
                    </label>
                    <input
                      type="text"
                      placeholder="Dein Cevex-Benutzername"
                      value={cevex_user}
                      onChange={(e) =>
                        updateSetting("cevex_user", e.target.value)
                      }
                      className="w-full rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                      style={{
                        background: "var(--bg-subtle)",
                        borderColor: "var(--border)",
                        color: "var(--text-primary)",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      className="mb-1 block text-[11.5px] font-medium"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Passwort
                    </label>
                    <input
                      type="password"
                      placeholder="••••••••"
                      value={cevex_pass ?? ""}
                      onChange={(e) => {
                        if (rememberLogins) {
                          updateSetting("cevex_pass", e.target.value);
                        }
                      }}
                      className="w-full rounded-lg border px-3 py-2 text-[12.5px] outline-none focus:border-[var(--accent)]"
                      style={{
                        background: "var(--bg-subtle)",
                        borderColor: "var(--border)",
                        color: "var(--text-primary)",
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    disabled={cevexBusy}
                    onClick={handleRunCevexSync}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                    style={{ background: "var(--accent)" }}
                  >
                    {cevexBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    {cevexBusy ? "Synchronisiere…" : "Jetzt synchronisieren"}
                  </button>

                  {cevexStatus && (
                    <div
                      className="rounded-lg border px-3 py-2 text-[12px] leading-snug"
                      style={{
                        borderColor: cevexStatus.ok
                          ? "color-mix(in srgb, var(--success) 35%, transparent)"
                          : "var(--warn-border)",
                        background: cevexStatus.ok
                          ? "var(--success-soft)"
                          : "var(--warn-soft)",
                        color: cevexStatus.ok ? "var(--success)" : "var(--warn)",
                      }}
                    >
                      {cevexStatus.text}
                    </div>
                  )}

                  <div
                    className="flex items-center justify-between gap-3 rounded-xl border p-3 text-[12.5px]"
                    style={{
                      background: "var(--bg-app)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <label htmlFor="cevex-sync-time">
                      Tägliche Sync-Uhrzeit
                    </label>
                    <CleanTimePicker
                      value={cevex_sync_time ?? "19:00"}
                      onChange={(val) => updateSetting("cevex_sync_time", val)}
                      className="w-[104px]"
                      align="right"
                    />
                  </div>
                  <label
                    className="flex cursor-pointer items-center justify-between rounded-xl border p-3 text-[12.5px]"
                    style={{
                      background: "var(--bg-app)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <span>Täglich im Hintergrund abfragen</span>
                    <input
                      type="checkbox"
                      checked={cevex_auto_sync}
                      onChange={(e) =>
                        updateSetting("cevex_auto_sync", e.target.checked)
                      }
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                  </label>
                  <label
                    className="flex cursor-pointer items-center justify-between rounded-xl border p-3 text-[12.5px]"
                    style={{
                      background: "var(--bg-app)",
                      borderColor: "var(--border)",
                    }}
                  >
                    <span>Beim Öffnen der App sofort aktualisieren</span>
                    <input
                      type="checkbox"
                      checked={cevex_sync_on_open ?? true}
                      onChange={(e) =>
                        updateSetting("cevex_sync_on_open", e.target.checked)
                      }
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                  </label>
                </div>
              ) : (
                <div className="flex flex-1 flex-col gap-3">
                  <p
                    className="text-[12.5px] leading-relaxed"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Notlösung: Markiere deine Noten in Cevex (Strg+C) und füge
                    sie hier ein. Duplikate werden automatisch übersprungen.
                  </p>
                  <textarea
                    rows={10}
                    placeholder={"MA - Mathematik\n12.11.2026\t11\tKlausur 1\tKlausur"}
                    value={cevexRawText}
                    onChange={(e) => setCevexRawText(e.target.value)}
                    className="w-full flex-1 resize-none rounded-xl border p-3 font-mono text-[12px] outline-none focus:border-[var(--accent)]"
                    style={{
                      background: "var(--bg-subtle)",
                      borderColor: "var(--border)",
                      color: "var(--text-primary)",
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleCevexImport}
                    className="w-full rounded-lg px-4 py-2 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
                    style={{ background: "var(--accent)" }}
                  >
                    Noten übernehmen
                  </button>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
