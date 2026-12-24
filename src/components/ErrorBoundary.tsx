import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Fängt unerwartete Laufzeitfehler ab, damit die App nach Updates oder Syncs
 * nie in einem leeren Bildschirm abstürzt. Lokale Daten bleiben erhalten.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || "Unbekannter Fehler",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[planer.] UI-Fehler abgefangen:", error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="flex h-full w-full items-center justify-center p-6"
        style={{ background: "var(--bg-app)", color: "var(--text-primary)" }}
      >
        <div
          className="w-full max-w-[380px] rounded-2xl border p-6 text-center"
          style={{
            background: "var(--bg-surface)",
            borderColor: "var(--border-strong)",
            boxShadow: "var(--shadow-pop)",
          }}
        >
          <h1 className="text-[17px] font-semibold">planer. neu laden</h1>
          <p
            className="mt-2 text-[12.5px] leading-relaxed"
            style={{ color: "var(--text-secondary)" }}
          >
            Es ist kurz ein Anzeigefehler aufgetreten. Deine Daten sind sicher
            gespeichert.
          </p>
          {this.state.message && (
            <p
              className="mt-2 truncate rounded-lg border px-2.5 py-1.5 text-[11px]"
              style={{
                background: "var(--bg-subtle)",
                borderColor: "var(--border)",
                color: "var(--text-muted)",
              }}
              title={this.state.message}
            >
              {this.state.message}
            </p>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 w-full rounded-xl px-4 py-2.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
            style={{ background: "var(--accent)" }}
          >
            App neu laden
          </button>
        </div>
      </div>
    );
  }
}
