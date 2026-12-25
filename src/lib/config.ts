export type Mode = 'sheets' | 'demo';

export interface AppConfig {
  mode: Mode | null;
  clientId: string;
}

/**
 * Public Google identifiers for the Job Ledger Cloud project. None of these are secrets:
 * every browser that opens the app receives them. The API key only works for the Picker API,
 * and only from the app's own web addresses. Override them with VITE_* variables if you fork.
 */
const env = import.meta.env;
export const GOOGLE = {
  clientId: (env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '466298856582-mti5gr9c42dae3pmqdmr5jrl0h3ljo3f.apps.googleusercontent.com',
  apiKey: (env.VITE_GOOGLE_API_KEY as string | undefined)?.trim() || 'AIzaSyARW5gcwf5XqfSPPvcyYonqfrJP1ZsCfyA',
  appId: (env.VITE_GOOGLE_APP_ID as string | undefined)?.trim() || '466298856582',
};

const KEY = 'jl.config';
const SHEET_KEY = 'jl.sheet';

export function loadConfig(): AppConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AppConfig>;
    return { mode: raw.mode ?? null, clientId: raw.clientId || GOOGLE.clientId };
  } catch {
    return { mode: null, clientId: GOOGLE.clientId };
  }
}

export function saveConfig(c: AppConfig) {
  // Don't store the built-in Client ID, so a new one in a later build takes effect.
  const clientId = c.clientId === GOOGLE.clientId ? '' : c.clientId;
  localStorage.setItem(KEY, JSON.stringify({ mode: c.mode, clientId }));
}

export interface SheetRef {
  id: string;
  title: string;
}

/** The signed-in user's tracker sheet, cached on this device (the source of truth is in their Drive). */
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
