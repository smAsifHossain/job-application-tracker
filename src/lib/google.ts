/**
 * Google sign-in (Google Identity Services, token model) and a thin Sheets API client.
 * Everything runs in the browser with the signed-in user's own access to the sheet.
 */

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_KEY = 'jl.token';
const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

interface Token {
  access_token: string;
  expires_at: number;
}

// Minimal typing for the parts of the GIS library we use.
interface TokenResponse {
  access_token: string;
  expires_in: number;
  error?: string;
  error_description?: string;
}
interface GoogleOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type: string; message?: string }) => void;
  }): { requestAccessToken(o?: { prompt?: string }): void };
  revoke(token: string, done?: () => void): void;
}
declare global {
  interface Window {
    google?: { accounts: { oauth2: GoogleOAuth2 } };
  }
}

export class AuthError extends Error {
  constructor(message = 'Your Google sign-in has expired.') {
    super(message);
    this.name = 'AuthError';
  }
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoading = null;
        reject(new Error('Could not load Google sign-in. Check your connection.'));
      };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

/** Start loading the sign-in library early so the button opens the popup immediately. */
export const preloadGoogle = () => loadGis().catch(() => {});

export function getToken(): string | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as Token | null;
    if (t && t.expires_at - 60_000 > Date.now()) return t.access_token;
  } catch {
    /* ignore */
  }
  return null;
}

export function hasValidToken() {
  return getToken() !== null;
}

/** Must be called from a click (it opens a Google popup). */
export async function signIn(clientId: string): Promise<void> {
  await loadGis();
  const oauth2 = window.google!.accounts.oauth2;
  await new Promise<void>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) {
          reject(new Error(r.error_description || r.error || 'Sign-in failed.'));
          return;
        }
        const t: Token = { access_token: r.access_token, expires_at: Date.now() + r.expires_in * 1000 };
        localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
        resolve();
      },
      error_callback: (e) =>
        reject(new Error(e.type === 'popup_closed' ? 'The Google sign-in window was closed.' : e.message || e.type)),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

export function signOut() {
  const t = getToken();
  localStorage.removeItem(TOKEN_KEY);
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t);
}

/** Call the Sheets API. `path` is relative to /v4/spreadsheets/. */
export async function sheetsApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const token = getToken();
  if (!token) throw new AuthError();
  const res = await fetch(API + path, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    throw new AuthError();
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      msg = j?.error?.message ?? msg;
    } catch {
      /* ignore */
    }
    if (res.status === 403) msg = `Google refused access to the sheet. Is it shared with this Google account? (${msg})`;
    if (res.status === 404) msg = 'Sheet not found. Check the sheet link in Settings.';
    throw new Error(msg);
  }
  return (await res.json()) as T;
}
