// Job Ledger server function (Supabase Edge Function, Deno).
//
// Signed-in users call this to read and write their own tracker sheet. The sheet is
// shared with the app's Google service account ("robot"), and this function is the
// only place that holds the robot's key. Each account can open exactly one sheet: the
// one it connected. A sheet can belong to only one account.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   GOOGLE_SERVICE_ACCOUNT  the robot's JSON key, pasted whole
// Provided by Supabase automatically: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL.

import { createClient } from 'npm:@supabase/supabase-js@2';
import postgres from 'npm:postgres@3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const fail = (message: string, status = 400) => json({ error: { message } }, status);

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1 });
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

// ---------- one table: which sheet is whose ----------

let schemaReady: Promise<unknown> | null = null;
function ensureSchema() {
  schemaReady ??= sql`
    create table if not exists public.trackers (
      user_id uuid primary key references auth.users on delete cascade,
      sheet_id text not null unique,
      sheet_title text not null default '',
      created_at timestamptz not null default now()
    )`
    .then(() => sql`alter table public.trackers enable row level security`)
    .catch((e) => {
      schemaReady = null;
      throw e;
    });
  return schemaReady;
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
      scope: 'https://www.googleapis.com/auth/spreadsheets',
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST.', 405);

  try {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !auth.user) return fail('Please log in again.', 401);
    const userId = auth.user.id;

    await ensureSchema();
    const input = (await req.json()) as { action?: string; sheetId?: string; path?: string; method?: string; body?: unknown };

    if (input.action === 'get') {
      const [row] = await sql`select sheet_id, sheet_title from public.trackers where user_id = ${userId}`;
      return json({ sheet: row ? { id: row.sheet_id, title: row.sheet_title } : null, robot: serviceAccount().client_email });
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
      const [owner] = await sql`select user_id from public.trackers where sheet_id = ${id}`;
      if (owner && owner.user_id !== userId) return fail('That sheet is already connected to another Job Ledger account.', 409);
      await sql`
        insert into public.trackers (user_id, sheet_id, sheet_title) values (${userId}, ${id}, ${title})
        on conflict (user_id) do update set sheet_id = excluded.sheet_id, sheet_title = excluded.sheet_title`;
      return json({ sheet: { id, title } });
    }

    if (input.action === 'disconnect') {
      await sql`delete from public.trackers where user_id = ${userId}`;
      return json({ ok: true });
    }

    if (input.action === 'sheets') {
      const [row] = await sql`select sheet_id from public.trackers where user_id = ${userId}`;
      if (!row) return fail('Connect your sheet first.', 409);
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
