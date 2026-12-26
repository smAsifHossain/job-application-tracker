// Job Ledger server function (Supabase Edge Function, Deno).
//
// 1. Accounts: username + password. Passwords are stored as salted PBKDF2 hashes, and
//    browsers get a random session token, of which only a hash is stored.
// 2. Sheets: a logged-in user reads and writes their own tracker sheet. The sheet is
//    shared with the app's Google service account ("robot"), and this function is the
//    only place that holds the robot's key. Each account opens only the sheets it connected:
//    one per tracker (jobs, and optionally PhD). A sheet belongs to one account and tracker.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   GOOGLE_SERVICE_ACCOUNT  the robot's JSON key, pasted whole
// Provided by Supabase automatically: SUPABASE_DB_URL.
// Deploy with JWT checks off (supabase/config.toml), because the app uses its own sessions.

import postgres from 'npm:postgres@3';
import {
  dummyHash,
  hashPassword,
  newSession,
  normalizeUsername,
  passwordProblem,
  tokenHash,
  usernameProblem,
  verifyPassword,
} from './auth.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const fail = (message: string, status = 400) => json({ error: { message } }, status);

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });

// ---------- tables, in a schema the public database API doesn't expose ----------

let schemaReady: Promise<unknown> | null = null;
function ensureSchema() {
  schemaReady ??= sql
    .begin(async (tx) => {
      await tx`create schema if not exists job_ledger`;
      await tx`revoke all on schema job_ledger from public, anon, authenticated`;
      await tx`
        create table if not exists job_ledger.users (
          id uuid primary key default gen_random_uuid(),
          username text not null unique,
          display_name text not null default '',
          password_hash text not null,
          failed_logins int not null default 0,
          locked_until timestamptz,
          created_at timestamptz not null default now()
        )`;
      await tx`
        create table if not exists job_ledger.sessions (
          token_hash text primary key,
          user_id uuid not null references job_ledger.users on delete cascade,
          expires_at timestamptz not null,
          created_at timestamptz not null default now()
        )`;
      await tx`
        create table if not exists job_ledger.trackers (
          user_id uuid not null references job_ledger.users on delete cascade,
          kind text not null default 'jobs',
          sheet_id text not null unique,
          sheet_title text not null default '',
          created_at timestamptz not null default now(),
          primary key (user_id, kind)
        )`;
      // Older installs had one tracker per account: add the kind and widen the key.
      await tx`alter table job_ledger.trackers add column if not exists kind text not null default 'jobs'`;
      const [pk] = await tx`
        select array_length(conkey, 1) as n from pg_constraint
        where conrelid = 'job_ledger.trackers'::regclass and contype = 'p'`;
      if (pk && Number(pk.n) === 1) {
        await tx`alter table job_ledger.trackers drop constraint trackers_pkey`;
        await tx`alter table job_ledger.trackers add primary key (user_id, kind)`;
      }
    })
    .catch((e) => {
      schemaReady = null;
      throw e;
    });
  return schemaReady;
}

// ---------- accounts ----------

const SESSION_DAYS = 90;
const MAX_FAILED = 10;
const LOCK_MINUTES = 15;

interface User {
  id: string;
  username: string;
  display_name: string;
}
const sessionExpiry = () => new Date(Date.now() + SESSION_DAYS * 86_400_000);
const publicUser = (u: User) => ({ username: u.username, name: u.display_name || u.username });

async function startSession(userId: string) {
  const s = await newSession();
  await sql`
    insert into job_ledger.sessions (token_hash, user_id, expires_at)
    values (${s.hash}, ${userId}, ${sessionExpiry()})`;
  // Tidy up expired sessions now and then.
  if (Math.random() < 0.05) await sql`delete from job_ledger.sessions where expires_at < now()`;
  return s.token;
}

/** The logged-in user for this request, or null. Sessions renew themselves while in use. */
async function sessionUser(req: Request): Promise<(User & { tokenHash: string }) | null> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.length > 100) return null;
  const hash = await tokenHash(token);
  const [row] = await sql`
    select u.id, u.username, u.display_name, s.expires_at
    from job_ledger.sessions s join job_ledger.users u on u.id = s.user_id
    where s.token_hash = ${hash} and s.expires_at > now()`;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() - Date.now() < (SESSION_DAYS - 1) * 86_400_000) {
    await sql`update job_ledger.sessions set expires_at = ${sessionExpiry()} where token_hash = ${hash}`;
  }
  return { id: row.id, username: row.username, display_name: row.display_name, tokenHash: hash };
}

async function signUp(input: Record<string, unknown>) {
  const username = normalizeUsername(input.username);
  const problem = usernameProblem(username) ?? passwordProblem(input.password);
  if (problem) return fail(problem);
  const name = String(input.name ?? '').trim().slice(0, 80);
  const hash = await hashPassword(input.password as string);
  const [user] = await sql`
    insert into job_ledger.users (username, display_name, password_hash) values (${username}, ${name}, ${hash})
    on conflict (username) do nothing
    returning id, username, display_name`;
  if (!user) return fail('That username is taken. Pick another one.', 409);
  return json({ token: await startSession(user.id), user: publicUser(user as User) });
}

async function logIn(input: Record<string, unknown>) {
  const username = normalizeUsername(input.username);
  const password = typeof input.password === 'string' ? input.password : '';
  const wrong = () => fail('Wrong username or password.', 400);
  const [user] = username
    ? await sql`select id, username, display_name, password_hash, failed_logins, locked_until from job_ledger.users where username = ${username}`
    : [];
  if (!user) {
    await verifyPassword(password, await dummyHash()); // same time as a real check
    return wrong();
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    const minutes = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60_000);
    return fail(`Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, 429);
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    await sql`
      update job_ledger.users set
        failed_logins = case when failed_logins + 1 >= ${MAX_FAILED} then 0 else failed_logins + 1 end,
        locked_until = case when failed_logins + 1 >= ${MAX_FAILED} then ${new Date(Date.now() + LOCK_MINUTES * 60_000)} else locked_until end
      where id = ${user.id}`;
    return wrong();
  }
  await sql`update job_ledger.users set failed_logins = 0, locked_until = null where id = ${user.id}`;
  return json({ token: await startSession(user.id), user: publicUser(user as User) });
}

async function changePassword(user: User, input: Record<string, unknown>) {
  const problem = passwordProblem(input.next);
  if (problem) return fail(problem);
  const [row] = await sql`select password_hash from job_ledger.users where id = ${user.id}`;
  if (!row || !(await verifyPassword(String(input.current ?? ''), row.password_hash))) {
    return fail('Your current password isn’t right.');
  }
  await sql`update job_ledger.users set password_hash = ${await hashPassword(input.next as string)} where id = ${user.id}`;
  return json({ ok: true });
}

// ---------- Google access token for the robot (signed JWT, cached ~55 min) ----------

interface ServiceAccount {
  client_email: string;
  private_key: string;
}
let robot: ServiceAccount | null = null;
function serviceAccount(): ServiceAccount {
  if (!robot) {
    const raw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT');
    if (!raw) throw new Error('The GOOGLE_SERVICE_ACCOUNT secret is not set.');
    robot = JSON.parse(raw) as ServiceAccount;
  }
  return robot;
}

const b64url = (data: ArrayBuffer | string) =>
  btoa(typeof data === 'string' ? data : String.fromCharCode(...new Uint8Array(data)))
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

let token: { value: string; exp: number } | null = null;
async function googleToken(): Promise<string> {
  if (token && token.exp - 60 > Date.now() / 1000) return token.value;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.metadata.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${b64url(sig)}`,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Google refused the robot's key: ${body.error_description ?? body.error}`);
  token = { value: body.access_token, exp: now + body.expires_in };
  return token.value;
}

function sheets(path: string, method = 'GET', body?: unknown) {
  return googleToken().then((t) =>
    fetch('https://sheets.googleapis.com/v4/spreadsheets/' + path, {
      method,
      headers: { Authorization: `Bearer ${t}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

// ---------- requests ----------

const SHEET_ID = /^[A-Za-z0-9_-]{20,100}$/;
type Kind = 'jobs' | 'phd';
const kindOf = (v: unknown): Kind => (v === 'phd' ? 'phd' : 'jobs');
const KIND_NAME: Record<Kind, string> = { jobs: 'job tracker', phd: 'PhD tracker' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST.', 405);

  try {
    await ensureSchema();
    const input = (await req.json()) as Record<string, unknown> & {
      action?: string;
      sheetId?: string;
      tracker?: string;
      path?: string;
      method?: string;
      body?: unknown;
    };

    if (input.action === 'signup') return await signUp(input);
    if (input.action === 'login') return await logIn(input);

    const user = await sessionUser(req);
    if (!user) return fail('Please log in again.', 401);
    const userId = user.id;

    if (input.action === 'me') return json({ user: publicUser(user) });
    if (input.action === 'logout') {
      await sql`delete from job_ledger.sessions where token_hash = ${user.tokenHash}`;
      return json({ ok: true });
    }
    if (input.action === 'password') return await changePassword(user, input);

    const kind = kindOf(input.tracker);

    if (input.action === 'get') {
      const rows = await sql`select kind, sheet_id, sheet_title from job_ledger.trackers where user_id = ${userId}`;
      const ref = (k: Kind) => {
        const r = rows.find((x) => x.kind === k);
        return r ? { id: r.sheet_id, title: r.sheet_title } : null;
      };
      return json({ sheet: ref(kind), trackers: { jobs: ref('jobs'), phd: ref('phd') }, robot: serviceAccount().client_email });
    }

    if (input.action === 'connect') {
      const id = String(input.sheetId ?? '');
      if (!SHEET_ID.test(id)) return fail('That doesn’t look like a Google Sheets link.');
      const res = await sheets(`${id}?fields=properties.title`);
      if (res.status === 403 || res.status === 404) {
        return fail(`Job Ledger can’t open that sheet yet. Share it with ${serviceAccount().client_email} as an Editor, then try again.`);
      }
      if (!res.ok) return fail(`Google said: ${(await res.json())?.error?.message ?? res.statusText}`, 502);
      const title = (await res.json()).properties?.title ?? 'Untitled spreadsheet';
      // Reading isn't enough (public sheets are readable by anyone): the owner must have shared it as an Editor.
      const drive = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=capabilities(canEdit)&supportsAllDrives=true`, {
        headers: { Authorization: `Bearer ${await googleToken()}` },
      });
      const canEdit = drive.ok && (await drive.json()).capabilities?.canEdit === true;
      if (!canEdit) {
        return fail(`Job Ledger can see that sheet but can’t edit it. Share it with ${serviceAccount().client_email} as an Editor, then try again.`);
      }
      const [owner] = await sql`select user_id, kind from job_ledger.trackers where sheet_id = ${id}`;
      if (owner && owner.user_id !== userId) return fail('That sheet is already connected to another Job Ledger account.', 409);
      if (owner && owner.kind !== kind) {
        return fail(`That sheet is already your ${KIND_NAME[owner.kind as Kind]}. Use a separate sheet for each tracker.`, 409);
      }
      await sql`
        insert into job_ledger.trackers (user_id, kind, sheet_id, sheet_title) values (${userId}, ${kind}, ${id}, ${title})
        on conflict (user_id, kind) do update set sheet_id = excluded.sheet_id, sheet_title = excluded.sheet_title`;
      return json({ sheet: { id, title } });
    }

    if (input.action === 'disconnect') {
      await sql`delete from job_ledger.trackers where user_id = ${userId} and kind = ${kind}`;
      return json({ ok: true });
    }

    if (input.action === 'sheets') {
      const [row] = await sql`select sheet_id from job_ledger.trackers where user_id = ${userId} and kind = ${kind}`;
      if (!row) return fail(`Connect your ${KIND_NAME[kind]} sheet first.`, 409);
      const id: string = row.sheet_id;
      const path = String(input.path ?? '');
      // Only this account's own sheet, and only the calls the app makes.
      const allowed = path === id || path.startsWith(`${id}?`) || path.startsWith(`${id}/values/`) || path === `${id}:batchUpdate`;
      if (!allowed) return fail('Not allowed.', 403);
      const method = input.method === 'POST' ? 'POST' : 'GET';
      const res = await sheets(path, method, method === 'POST' ? input.body : undefined);
      return new Response(await res.text(), {
        status: res.status,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    return fail('Unknown action.');
  } catch (e) {
    console.error(e);
    return fail(e instanceof Error ? e.message : String(e), 500);
  }
});
