/**
 * Google sign-in (Google Identity Services, token model) and thin API helpers.
 * Everything runs in the browser with the signed-in user's own access.
 *
 * Scopes are all "non-sensitive", so the app needs no Google review:
 *  - drive.file: only spreadsheets this app created or the user picked
 *  - drive.appdata: a small private settings file (which sheet is yours)
 *  - openid/email/profile: your name and picture in the app
 */

const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.appdata',
].join(' ');
const TOKEN_KEY = 'jl.token';
const PROFILE_KEY = 'jl.profile';

interface Token {
  access_token: string;
  expires_at: number;
}

export interface Profile {
  email: string;
  name: string;
  picture: string;
}

// Minimal typing for the parts of the GIS library we use.
interface TokenResponse {
  access_token: string;
  expires_in: number;
  scope?: string;
  error?: string;
  error_description?: string;
}
interface GoogleOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    login_hint?: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type: string; message?: string }) => void;
  }): { requestAccessToken(o?: { prompt?: string }): void };
  revoke(token: string, done?: () => void): void;
  hasGrantedAllScopes(r: TokenResponse, ...scopes: string[]): boolean;
}
declare global {
  interface Window {
    google?: { accounts: { oauth2: GoogleOAuth2 } } & Record<string, any>;
  }
}

export class AuthError extends Error {
  constructor(message = 'Your Google sign-in has expired.') {
    super(message);
    this.name = 'AuthError';
  }
}

const scripts = new Map<string, Promise<void>>();
export function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scripts.delete(src);
        reject(new Error('Could not load a Google script. Check your connection.'));
      };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

const loadGis = () =>
  window.google?.accounts?.oauth2 ? Promise.resolve() : loadScript('https://accounts.google.com/gsi/client');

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

export const hasValidToken = () => getToken() !== null;

export function getStoredProfile(): Profile | null {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null') as Profile | null;
  } catch {
    return null;
  }
}

/** Must be called from a click (it opens a Google popup). Returns the signed-in profile. */
export async function signIn(clientId: string): Promise<Profile> {
  await loadGis();
  const oauth2 = window.google!.accounts.oauth2;
  const hint = getStoredProfile()?.email;
  await new Promise<void>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      login_hint: hint,
      callback: (r) => {
        if (r.error || !r.access_token) {
          reject(new Error(r.error_description || r.error || 'Sign-in failed.'));
          return;
        }
        const needed = ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive.appdata'];
        if (!oauth2.hasGrantedAllScopes(r, ...needed)) {
          reject(
            new Error(
              'Job Ledger needs both Google Drive permissions (your tracker sheet and its settings file). Sign in again and leave both boxes ticked.',
            ),
          );
          return;
        }
        const t: Token = { access_token: r.access_token, expires_at: Date.now() + r.expires_in * 1000 };
        localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
        resolve();
      },
      error_callback: (e) =>
        reject(new Error(e.type === 'popup_closed' ? 'The Google sign-in window was closed.' : e.message || e.type)),
    });
    client.requestAccessToken({ prompt: hint ? '' : 'select_account' });
  });
  const p = await googleFetch<{ email: string; name?: string; picture?: string }>(
    'https://www.googleapis.com/oauth2/v3/userinfo',
  );
  const profile: Profile = { email: p.email, name: p.name || p.email, picture: p.picture || '' };
  const previous = getStoredProfile();
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  if (previous && previous.email !== profile.email) localStorage.removeItem('jl.sheet');
  return profile;
}

export function signOut() {
  const t = getToken();
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(PROFILE_KEY);
  localStorage.removeItem('jl.sheet');
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t);
}

export function currentToken(): string {
  const t = getToken();
  if (!t) throw new AuthError();
  return t;
}

/** Authenticated fetch to any Google API. Parses JSON unless `raw` is set. */
export async function googleFetch<T>(
  url: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string>; raw?: boolean },
): Promise<T> {
  const token = currentToken();
  const isJson = init?.body !== undefined && typeof init.body !== 'string' && !(init.body instanceof Blob);
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(isJson ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
    body: isJson ? JSON.stringify(init!.body) : (init?.body as BodyInit | undefined),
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
    if (res.status === 403 || res.status === 404) {
      msg = `Job Ledger can't open this sheet. Choose it again from your Drive (Account → Change sheet). (${msg})`;
    }
    throw new Error(msg);
  }
  if (init?.raw) return (await res.text()) as T;
  return (await res.json()) as T;
}

/** Call the Sheets API. `path` is relative to /v4/spreadsheets/. */
export function sheetsApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  return googleFetch<T>('https://sheets.googleapis.com/v4/spreadsheets/' + path, init);
}
