export interface GoogleColorOption {
  id: string;
  label: string;
  hex: string;
}

export const GOOGLE_COLOR_PALETTE: GoogleColorOption[] = [
  { id: "10", label: "Grün", hex: "#51b749" },
  { id: "2", label: "Salbei", hex: "#7ae7bf" },
  { id: "7", label: "Türkis", hex: "#46d6db" },
  { id: "9", label: "Blau", hex: "#5484ed" },
  { id: "1", label: "Lavendel", hex: "#a4bdfc" },
  { id: "3", label: "Lila", hex: "#dbadff" },
  { id: "4", label: "Koralle", hex: "#ff887c" },
  { id: "11", label: "Rot", hex: "#dc2127" },
  { id: "6", label: "Orange", hex: "#ffb878" },
  { id: "5", label: "Gelb", hex: "#fbd75b" },
  { id: "8", label: "Grau", hex: "#7d8187" },
];

export interface GoogleColorCategory {
  key: string;
  label: string;
  defaultId: string;
}

export const GOOGLE_COLOR_CATEGORIES: GoogleColorCategory[] = [
  { key: "school", label: "Normale Stunde", defaultId: "10" },
  { key: "break", label: "Pause / Freistunde", defaultId: "8" },
  { key: "cancelled", label: "Ausfall / Selbstaufgaben", defaultId: "11" },
  { key: "klausur", label: "Klausur", defaultId: "11" },
  { key: "test", label: "Test", defaultId: "6" },
  { key: "referat", label: "Referat", defaultId: "4" },
  { key: "hausaufgabe", label: "Hausaufgabe", defaultId: "7" },
  { key: "abgabe", label: "Abgabe", defaultId: "5" },
  { key: "erinnerung", label: "Erinnerung", defaultId: "9" },
  { key: "bemerkung", label: "Bemerkung", defaultId: "3" },
  { key: "veranstaltung", label: "Veranstaltung", defaultId: "1" },
];

export function resolveGoogleColorId(
  customColors: Record<string, string> | undefined,
  key: string
): string {
  const found = customColors?.[key.toLowerCase()];
  if (found && GOOGLE_COLOR_PALETTE.some((c) => c.id === found)) {
    return found;
  }
  return (
    GOOGLE_COLOR_CATEGORIES.find((c) => c.key === key.toLowerCase())
      ?.defaultId ?? "9"
  );
}
