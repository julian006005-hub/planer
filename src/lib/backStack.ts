type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/**
 * Registriert einen LIFO-Zurück-Handler (z.B. für Drawer, Overlays, Noten-Detailansicht).
 * Gibt die Handler-Funktion `true` zurück, wurde die Zurück-Taste verarbeitet und
 * die App bleibt offen.
 */
export function registerBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const idx = handlers.lastIndexOf(handler);
    if (idx !== -1) handlers.splice(idx, 1);
  };
}

/**
 * Führt den obersten registrierten Zurück-Handler aus (zuletzt geöffnet = zuerst geschlossen).
 */
export function runTopBackHandler(): boolean {
  for (let i = handlers.length - 1; i >= 0; i -= 1) {
    if (handlers[i]()) {
      return true;
    }
  }
  return false;
}
