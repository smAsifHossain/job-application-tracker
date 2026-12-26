/**
 * Accounts (username + password) and the link to Google Sheets.
 *
 * Both go through the Job Ledger server function. The browser never talks to Google: the
 * server checks who you are and opens only the sheet your account connected, using the
 * app's robot account that you shared the sheet with.
 */
import { backendReady, SERVER } from './config';

export interface Profile {
  username: string;
  name: string;
  picture: string;
}

export class AuthError extends Error {
  constructor(message = 'Please log in again.') {
    super(message);
    this.name = 'AuthError';
  }
}

const SESSION_KEY = 'jl.session';

interface Stored {
  token: string;
  user: { username: string; name: string };
}

function stored(): Stored | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Stored | null;
    return s?.token && s.user?.username ? s : null;
  } catch {
    return null;
  }
}

const toProfile = (u: Stored['user']): Profile => ({ username: u.username, name: u.name || u.username, picture: '' });

/** The account logged in on this device, if any (it may have expired on the server). */
export function savedProfile(): Profile | null {
  const s = stored();
  return s ? toProfile(s.user) : null;
}

// Tell the app when someone logs in or out.
type Listener = (p: Profile | null) => void;
const listeners = new Set<Listener>();
export function onAuthChange(fn: Listener) {
  listeners.add(fn);
  return { unsubscribe: () => listeners.delete(fn) };
}
function setSession(s: Stored | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem('jl.sheet');
    localStorage.removeItem('jl.phdSheet');
  }
  const p = s ? toProfile(s.user) : null;
  listeners.forEach((fn) => fn(p));
}

/** Calls the Job Ledger server function. */
export async function callServer<T>(payload: Record<string, unknown>, opts: { auth?: boolean } = {}): Promise<T> {
  if (!backendReady()) throw new Error('Accounts aren’t switched on yet. Try the sample data for now.');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.auth !== false) {
    const s = stored();
    if (!s) throw new AuthError();
    headers.Authorization = `Bearer ${s.token}`;
  }
  let res: Response;
  try {
    res = await fetch(SERVER.url, { method: 'POST', headers, body: JSON.stringify(payload) });
  } catch {
    throw new Error('Couldn’t reach Job Ledger. Check your connection and try again.');
  }
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.status === 401 && opts.auth !== false) {
    setSession(null);
    throw new AuthError();
  }
  if (!res.ok) {
    let msg = body?.error?.message ?? `${res.status} ${res.statusText}`;
    if (payload.action === 'sheets' && (res.status === 403 || res.status === 404)) {
      msg = `Job Ledger can’t open your sheet. Make sure it’s still shared with ${SERVER.robot} as an Editor. (${msg})`;
    }
    throw new Error(msg);
  }
  return body as T;
}

export async function signUp(name: string, username: string, password: string): Promise<void> {
  const r = await callServer<Stored>({ action: 'signup', name: name.trim(), username: username.trim(), password }, { auth: false });
  setSession(r);
}

export async function logIn(username: string, password: string): Promise<void> {
  const r = await callServer<Stored>({ action: 'login', username: username.trim(), password }, { auth: false });
  setSession(r);
}

export async function logOut(): Promise<void> {
  try {
    if (stored()) await callServer({ action: 'logout' });
  } catch {
    /* logged out here either way */
  } finally {
    setSession(null);
  }
}

export async function changePassword(current: string, next: string): Promise<void> {
  await callServer({ action: 'password', current, next });
}

/** Checks the saved session with the server. Returns null (and forgets it) when it's no longer valid. */
export async function checkSession(): Promise<Profile | null> {
  const s = stored();
  if (!s) return null;
  try {
    const r = await callServer<{ user: Stored['user'] }>({ action: 'me' });
    if (r.user.name !== s.user.name || r.user.username !== s.user.username) setSession({ token: s.token, user: r.user });
    return toProfile(r.user);
  } catch (e) {
    if (e instanceof AuthError) return null;
    return toProfile(s.user); // offline or server busy: keep the saved login
  }
}

export type TrackerKind = 'jobs' | 'phd';

/** Call the Sheets API on your own sheet. `path` is relative to /v4/spreadsheets/. */
export function sheetsApi<T>(path: string, init?: { method?: string; body?: unknown }, tracker: TrackerKind = 'jobs'): Promise<T> {
  return callServer<T>({ action: 'sheets', tracker, path, method: init?.method ?? 'GET', body: init?.body });
}
