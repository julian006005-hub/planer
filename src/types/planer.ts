export type ThemeMode = "Dark" | "Light" | "System";

export type PageId = "dashboard" | "planer" | "noten" | "storage" | "settings";

export type CloudProvider = "Google Drive" | "OneDrive";

export interface HolidayEntry {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD (inclusive)
  name: string;
  stateCode: string;
}

export type StorageViewMode = "split" | CloudProvider;

export interface Termin {
  id: number;
  titel: string;
  datum: string; // YYYY-MM-DD (Startdatum)
  endDatum?: string; // YYYY-MM-DD (optional, inklusiv – z.B. Skilager 03.01.–09.01.)
  stunde: string; // z.B. "4", "4-5", "Pause", "Freistunde", "Zeit", ""
  start: string; // HH:MM
  ende: string; // HH:MM
  raum: string;
  typ: string;
  fach: string;
  wichtig: boolean;
  erinnerung?: string; // "none" | "at_lesson" | "1d" | "3d" | "7d"
  notiz?: string;
  google_id: string;
  google_event_id?: string;
}

export interface NoteEntry {
  id: number;
  fach: string;
  punkte: number;
  gewichtung: number;
  typ: "Klausur" | "Sonstige" | string;
  bemerkung: string;
  datum: string; // YYYY-MM-DD
  quelle: "Cevex" | "Lokal" | string;
}

export interface StandardPlanSlot {
  stunde: string;
  start: string;
  ende: string;
  fach: string;
  raum: string;
  lehrer: string;
  info?: string;
  geaendert?: boolean;
}

export interface DashboardFocusConfig {
  mode: "auto" | "reminder" | "subject" | "type" | "custom";
  subject?: string;
  typeFilter?: string;
  customLabel?: string;
  customValue?: string;
  customSub?: string;
}

export type DashboardModuleId =
  | "kpi_avg"
  | "kpi_focus"
  | "kpi_warn"
  | "warnings"
  | "subjects"
  | "today";

export interface DashboardWidgetConfig {
  id: DashboardModuleId;
  span: number; // 3..12 im 12-Spalten-Grid (frei per Maus ziehbar)
  minHeight?: number; // optionale Mindesthöhe in px (frei per Maus ziehbar)
  visible: boolean;
}

export interface CloudFileItem {
  id: string;
  name: string;
  kind: "folder" | "file";
  parentId: string;
  sizeBytes?: number;
  updatedAt: string;
  mimeType?: string;
}

export interface PlanerSettings {
  warn_tage_arbeit: number;
  warn_notenpunkte: number;
  theme_mode: ThemeMode;
  accent_color: string;
  highlight_color: string;
  warn_color: string;
  active_cloud: CloudProvider;
  storage_view_mode?: StorageViewMode;
  cloud_folder_stacks: Record<CloudProvider, [string, string][]>;
  bundesland?: string; // z.B. "TH", "BY", "NW", ...
  cached_holidays?: HolidayEntry[];
  cevex_url: string;
  cevex_user: string;
  cevex_pass?: string;
  cevex_auto_sync: boolean;
  cevex_sync_time?: string; // z.B. "19:00"
  cevex_sync_on_open?: boolean;
  last_cevex_sync_date?: string;
  vp_schulnummer: string;
  vp_user: string;
  vp_pass?: string;
  vp_klasse: string;
  last_vp_sync_date?: string;
  vp_known_courses: string[];
  vp_hidden_courses: string[];
  vp_standard_plan: Record<string, StandardPlanSlot[]>;
  vp_live_days?: Record<string, StandardPlanSlot[]>;
  dashboard_focus?: DashboardFocusConfig;
  dashboard_module_order?: DashboardModuleId[];
  dashboard_widgets?: DashboardWidgetConfig[];
  subject_targets?: Record<string, number>;
  custom_subjects?: string[];
  cevex_hidden_subjects?: string[];
  google_colors?: Record<string, string>;
  bar_style?: "solid" | "gradient";
  bar_animation?: boolean;
  accent_glow?: boolean;
  card_accent_strip?: boolean;
  avg_gradient_text?: boolean;
  avg_ring?: boolean;
  card_hover_lift?: boolean;
  live_pulse_dot?: boolean;
  cloud_sync_enabled?: boolean;
  saved_connections?: {
    google_email?: string;
    onedrive_path?: string;
    remember_logins?: boolean;
  };
}

/**
 * 1:1 kompatibel mit dem Format der alten `schulplaner_daten.json`
 * (Passwörter werden in V2 bewusst nicht unverschlüsselt in den Frontend-State geladen).
 */
export interface PlanerData {
  stundenplan: StandardPlanSlot[];
  termine: Termin[];
  noten: NoteEntry[];
  dateien: unknown[];
  einstellungen: PlanerSettings;
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  dataPath: string;
}

export interface WarningItem {
  id: string;
  kind: "exam" | "grade";
  title: string;
  detail: string;
  badge: string;
  tone: "highlight" | "warn";
}

export interface SubjectSummary {
  fach: string;
  average: number;
  note: number;
  klausurAvg: number | null;
  sonstigeAvg: number | null;
  count: number;
  critical: boolean;
  trend: number | null; // Differenz letzte Note vs. Schnitt davor
}
