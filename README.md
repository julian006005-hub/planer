# planer.

Moderner, extrem leichtgewichtiger Schulplaner für **Windows** (und vorbereitet für **Android**) — gebaut mit **Tauri 2, React, TypeScript, Tailwind CSS v4 & Rust**.

## Download & Installation (Windows)

1. Öffne die [Releases](https://github.com/julian006005-hub/planer/releases/latest) und lade **`planer._x.y.z_x64-setup.exe`** herunter.
2. Doppelklicken & installieren — startet komplett leer ohne fremde Daten.
3. Künftige Updates werden automatisch in der App angezeigt (oder unter **Einstellungen → Nach Updates suchen**) und signiert installiert.

## Funktionen

- **Übersicht (Dashboard):** Oberstufen-Gesamtschnitt (0–15 Punkte), anpassbares Widget-Grid (Drag & Resize), Fokus-Karte und Warnungen für anstehende Termine/Unterkurse.
- **Termine & Plan:** Monats-/Tageskalender mit **Drag-and-Drop** (Pointer-Events, Touch-kompatibel), Hover-Schnellaktionen, Ferienkalender (alle 16 Bundesländer), Live-Stundenplan (**VpMobil24**) inkl. Kurs-Filter, Pausen, Freistunden & automatischem 28-Tage-Standardplan.
- **2-Wege-Google-Kalender-Sync:** Diff-basierter Sync in 3 eigene Kalender (`planer. · Schule`, `planer. · Klausuren & Tests`, `planer. · Erinnerungen`) ohne Duplikate und mit Rate-Limit-Schutz.
- **Noten & Cevex:** Oberstufen-Gewichtung (Klausuren 1/3, Sonstige 2/3), Verlaufsgraph mit Ziel-Linie & Noten-Empfehlung (`Halbjahr | Endjahr`), HTTP-Sync + Text-Import (ohne Playwright/Chromium).
- **Cloud Storage:** Integrierter Explorer für Google Drive & OneDrive.

## Datenschutz

Alle persönlichen Daten, Logins und Tokens werden **ausschließlich lokal** auf dem jeweiligen Gerät unter `%APPDATA%\de.planer.app\` gespeichert. Im Repository und in den Installern sind keinerlei Zugangsdaten enthalten.

## Entwicklung & Release

```bash
npm install
npm run tauri dev
```

Signiertes Windows-Release bauen:

```powershell
# Version in package.json & src-tauri/tauri.conf.json anpassen, dann:
.\release.ps1 -Notes "Beschreibung der Änderungen"
```

Die 3 erzeugten Dateien (`*-setup.exe`, `*.sig`, `latest.json`) als neues GitHub-Release (`vX.Y.Z`) hochladen.
