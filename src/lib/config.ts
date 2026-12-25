export type Mode = 'sheets' | 'demo';

export interface AppConfig {
  mode: Mode | null;
}

/**
 * Public identifiers for the Job Ledger backend. None of these are secrets: every browser that
 * opens the app receives them. The Supabase "anon" key only allows what the database rules and
 * the server function allow. Override them with VITE_* variables if you fork this.
 */
const env = import.meta.env;
const pick = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim()) || fallback;
export const SUPABASE = {
  url: pick(env.VITE_SUPABASE_URL, ''),
  anonKey: pick(env.VITE_SUPABASE_ANON_KEY, ''),
  /** The Google service account each user shares their sheet with. */
  robot: pick(env.VITE_ROBOT_EMAIL, 'job-ledger-robot@job-ledger-518803.iam.gserviceaccount.com'),
};
export const backendReady = () => !!SUPABASE.url && !!SUPABASE.anonKey;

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
