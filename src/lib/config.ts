export type Mode = 'sheets' | 'demo';

export interface AppConfig {
  mode: Mode | null;
  clientId: string;
  spreadsheetId: string;
}

const KEY = 'jl.config';
export const ENV_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';

export function loadConfig(): AppConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AppConfig>;
    return {
      mode: raw.mode ?? null,
      clientId: raw.clientId || ENV_CLIENT_ID,
      spreadsheetId: raw.spreadsheetId ?? '',
    };
  } catch {
    return { mode: null, clientId: ENV_CLIENT_ID, spreadsheetId: '' };
  }
}

export function saveConfig(c: AppConfig) {
  // Don't store the build's own Client ID, so a new one in a later build takes effect.
  const clientId = c.clientId === ENV_CLIENT_ID ? '' : c.clientId;
  localStorage.setItem(KEY, JSON.stringify({ ...c, clientId }));
}

/** Accepts a full Google Sheets URL or a bare spreadsheet ID. */
export function extractSpreadsheetId(input: string): string {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : '';
}
