export type Mode = 'sheets' | 'demo';

export interface AppConfig {
  mode: Mode | null;
}

/**
 * Where the Job Ledger server function lives. Neither value is a secret. Override them with
 * VITE_* variables if you fork this.
 */
const env = import.meta.env;
const pick = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim()) || fallback;
/** The Supabase project that runs the server function, e.g. https://abcd.supabase.co */
const PROJECT_URL = pick(env.VITE_SUPABASE_URL, 'https://afwlhpvyfxootaqdbrsf.supabase.co').replace(/\/+$/, '');
export const SERVER = {
  url: PROJECT_URL ? `${PROJECT_URL}/functions/v1/sheets` : '',
  /** The Google service account each user shares their sheet with. */
  robot: pick(env.VITE_ROBOT_EMAIL, 'job-ledger-robot@job-ledger-518803.iam.gserviceaccount.com'),
};
export const backendReady = () => !!SERVER.url;

const KEY = 'jl.config';
const SHEET_KEY = 'jl.sheet';

export function loadConfig(): AppConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AppConfig>;
    return { mode: raw.mode === 'sheets' || raw.mode === 'demo' ? raw.mode : null };
  } catch {
    return { mode: null };
  }
}

export function saveConfig(c: AppConfig) {
  localStorage.setItem(KEY, JSON.stringify({ mode: c.mode }));
}

export interface SheetRef {
  id: string;
  title: string;
}

/** The signed-in user's tracker sheet, cached on this device (the server keeps the real record). */
export function loadCachedSheet(): SheetRef | null {
  try {
    return JSON.parse(localStorage.getItem(SHEET_KEY) ?? 'null') as SheetRef | null;
  } catch {
    return null;
  }
}

export function cacheSheet(s: SheetRef | null) {
  if (s) localStorage.setItem(SHEET_KEY, JSON.stringify(s));
  else localStorage.removeItem(SHEET_KEY);
}

/** Accepts a full Google Sheets link or a bare spreadsheet ID. */
export function extractSpreadsheetId(input: string): string {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,100}$/.test(s) ? s : '';
}
