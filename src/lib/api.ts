/**
 * Accounts (email + password, via Supabase Auth) and the link to Google Sheets.
 *
 * The browser never talks to Google directly. Sheets requests go to the Job Ledger server
 * function, which checks who you are and opens only the sheet your account connected,
 * using the app's robot account that you shared the sheet with.
 */
import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { backendReady, SUPABASE } from './config';

let client: SupabaseClient | null = null;
/** Created on first use, so the sample data and tests work without a backend. */
function sb(): SupabaseClient {
  if (!backendReady()) throw new Error('Accounts aren’t switched on yet. Try the sample data for now.');
  client ??= createClient(SUPABASE.url, SUPABASE.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'jl.auth' },
  });
  return client;
}

export async function currentSession(): Promise<Session | null> {
  return (await sb().auth.getSession()).data.session;
}

export interface Profile {
  email: string;
  name: string;
  picture: string;
}

export class AuthError extends Error {
  constructor(message = 'Please log in again.') {
    super(message);
    this.name = 'AuthError';
  }
}

export function profileOf(user: User | null | undefined): Profile | null {
  if (!user) return null;
  const email = user.email ?? '';
  const name = (user.user_metadata?.full_name as string | undefined)?.trim() || email.split('@')[0];
  return { email, name, picture: '' };
}

const friendly = (message: string) => {
  if (/invalid login credentials/i.test(message)) return 'That email and password don’t match an account.';
  if (/email not confirmed/i.test(message)) return 'Confirm your email first: open the link we sent you.';
  if (/user already registered/i.test(message)) return 'There’s already an account with that email. Log in instead.';
  if (/password should be at least/i.test(message)) return 'Use a password of at least 8 characters.';
  if (/rate limit/i.test(message)) return 'Too many tries. Wait a minute and try again.';
  return message;
};

async function check<T extends { error: { message: string } | null }>(p: Promise<T>): Promise<T> {
  const r = await p;
  if (r.error) throw new Error(friendly(r.error.message));
  return r;
}

const siteUrl = () => location.origin + location.pathname;

/** Returns true when the account is ready, false when the email still needs confirming. */
export async function signUp(name: string, email: string, password: string): Promise<boolean> {
  const { data } = await check(
    sb().auth.signUp({ email, password, options: { data: { full_name: name.trim() }, emailRedirectTo: siteUrl() } }),
  );
  return !!data.session;
}

export async function logIn(email: string, password: string): Promise<void> {
  await check(sb().auth.signInWithPassword({ email, password }));
}

export async function sendPasswordReset(email: string): Promise<void> {
  await check(sb().auth.resetPasswordForEmail(email, { redirectTo: siteUrl() }));
}

export async function setNewPassword(password: string): Promise<void> {
  await check(sb().auth.updateUser({ password }));
}

export async function logOut(): Promise<void> {
  localStorage.removeItem('jl.sheet');
  await sb().auth.signOut();
}

export const onAuthChange = (fn: (event: string, session: Session | null) => void) =>
  sb().auth.onAuthStateChange((event, session) => fn(event, session)).data.subscription;

async function accessToken(): Promise<string> {
  const session = await currentSession();
  if (!session) throw new AuthError();
  return session.access_token;
}

/** Calls the Job Ledger server function. */
export async function callServer<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${SUPABASE.url}/functions/v1/sheets`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      apikey: SUPABASE.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) throw new AuthError();
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    let msg = body?.error?.message ?? `${res.status} ${res.statusText}`;
    if (payload.action === 'sheets' && (res.status === 403 || res.status === 404)) {
      msg = `Job Ledger can’t open your sheet. Make sure it’s still shared with ${SUPABASE.robot} as an Editor. (${msg})`;
    }
    throw new Error(msg);
  }
  return body as T;
}

/** Call the Sheets API on your own sheet. `path` is relative to /v4/spreadsheets/. */
export function sheetsApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  return callServer<T>({ action: 'sheets', path, method: init?.method ?? 'GET', body: init?.body });
}
