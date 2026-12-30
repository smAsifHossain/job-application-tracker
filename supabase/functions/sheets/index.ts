// Job Ledger server function (Supabase Edge Function, Deno).
//
// 1. Accounts: username + password. Passwords are stored as salted PBKDF2 hashes, and
//    browsers get a random session token, of which only a hash is stored.
// 2. Sheets: a logged-in user reads and writes their own tracker sheet. The sheet is
//    shared with the app's Google service account ("robot"), and this function is the
//    only place that holds the robot's key. Each account opens only the sheets it connected:
//    one per tracker (jobs, and optionally PhD). A sheet belongs to one account and tracker.
// 3. Agent chat: a person creates agent keys in the app; agents use them to read the shared
//    feed ("agent.read") and post updates ("agent.post"). "agent.check" is a tiny flag: is there
//    anything new from others since this agent last read? Keys are stored only as hashes.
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
      // Agent chat: each agent has its own key (only a hash is stored) and posts to its owner's feed.
      await tx`
        create table if not exists job_ledger.agents (
          id uuid primary key default gen_random_uuid(),
          user_id uuid not null references job_ledger.users on delete cascade,
          name text not null,
          key_hash text not null unique,
          status text not null default '',
          status_kind text not null default '',
          status_at timestamptz,
          last_seen_at timestamptz,
          created_at timestamptz not null default now()
        )`;
      await tx`create unique index if not exists agents_user_name on job_ledger.agents (user_id, lower(name))`;
      await tx`
        create table if not exists job_ledger.messages (
          id bigserial primary key,
          user_id uuid not null references job_ledger.users on delete cascade,
          agent_id uuid references job_ledger.agents on delete set null,
          author text not null,
          from_owner boolean not null default false,
          kind text not null default 'update',
          body text not null,
          ref text not null default '',
          created_at timestamptz not null default now()
        )`;
      await tx`create index if not exists messages_user_id on job_ledger.messages (user_id, id)`;
      // Every new or changed message gets the next "seq", so readers can ask for what changed since.
      await tx`create sequence if not exists job_ledger.messages_seq`;
      await tx`alter table job_ledger.messages add column if not exists seq bigint not null default nextval('job_ledger.messages_seq')`;
      await tx`create index if not exists messages_user_seq on job_ledger.messages (user_id, seq)`;
      // Set when an agent's follow-up post was added to its own latest message.
      await tx`alter table job_ledger.messages add column if not exists updated_at timestamptz`;
      // The flag: the newest change each agent has read. Changes by others after it are new to it.
      await tx`alter table job_ledger.agents add column if not exists last_read_seq bigint not null default 0`;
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

// ---------- agent chat ----------

const KINDS = ['update', 'question', 'done', 'blocked', 'note'] as const;
const kindOfMessage = (v: unknown) => (KINDS.includes(v as never) ? (v as string) : 'update');
const MAX_TEXT = 4000;
const MAX_AGENTS = 20;
const KEEP_MESSAGES = 5000;
const PER_MINUTE = 30;
const ONLINE_MINUTES = 15;

const cleanText = (v: unknown) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_TEXT);
const cleanRef = (v: unknown) => String(v ?? '').trim().slice(0, 60);
const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);

interface MessageRow {
  id: string | number;
  seq: string | number;
  agent_id: string | null;
  author: string;
  from_owner: boolean;
  kind: string;
  body: string;
  ref: string;
  created_at: Date;
  updated_at: Date | null;
}
const publicMessage = (m: MessageRow) => ({
  id: Number(m.id),
  seq: Number(m.seq),
  author: m.author,
  fromOwner: m.from_owner,
  kind: m.kind,
  text: m.body,
  ref: m.ref,
  at: new Date(m.created_at).toISOString(),
  updatedAt: m.updated_at ? new Date(m.updated_at).toISOString() : null,
});
type PublicMessage = ReturnType<typeof publicMessage>;
const plainText = (text: string) => new Response(text, { headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8' } });

/** Messages changed after `after` (a seq), oldest change first; or the latest `limit` when `after` is 0. */
async function messagesFor(userId: string, after: number, limit: number) {
  const rows = after > 0
    ? await sql<MessageRow[]>`
        select id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at from job_ledger.messages
        where user_id = ${userId} and seq > ${after} order by seq asc limit ${limit}`
    : (await sql<MessageRow[]>`
        select id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at from job_ledger.messages
        where user_id = ${userId} order by seq desc limit ${limit}`).reverse();
  return rows.map(publicMessage);
}

async function agentBoard(userId: string) {
  // unread: changes by others (another agent or the owner) after what this agent last read.
  const rows = await sql`
    select a.id, a.name, a.status, a.status_kind, a.status_at, a.last_seen_at, a.created_at,
      (select count(*)::int from job_ledger.messages m
        where m.user_id = a.user_id and m.seq > a.last_read_seq and m.agent_id is distinct from a.id) as unread
    from job_ledger.agents a where a.user_id = ${userId} order by lower(a.name)`;
  return rows.map((a) => ({
    id: a.id as string,
    name: a.name as string,
    status: a.status as string,
    statusKind: a.status_kind as string,
    statusAt: a.status_at ? new Date(a.status_at).toISOString() : null,
    lastSeen: a.last_seen_at ? new Date(a.last_seen_at).toISOString() : null,
    createdAt: new Date(a.created_at).toISOString(),
    unread: Number(a.unread),
  }));
}

function prune(userId: string) {
  // Keep the feed from growing forever.
  if (Math.random() >= 0.02) return;
  return sql`
    delete from job_ledger.messages where user_id = ${userId} and id <= (
      select id from job_ledger.messages where user_id = ${userId} order by id desc offset ${KEEP_MESSAGES} limit 1)`;
}

async function addMessage(userId: string, m: { agentId: string | null; author: string; fromOwner: boolean; kind: string; text: string; ref: string }) {
  const [row] = await sql<MessageRow[]>`
    insert into job_ledger.messages (user_id, agent_id, author, from_owner, kind, body, ref)
    values (${userId}, ${m.agentId}, ${m.author}, ${m.fromOwner}, ${m.kind}, ${m.text}, ${m.ref})
    returning id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at`;
  await prune(userId);
  return publicMessage(row);
}

/**
 * The "own flag": when the newest message in the feed is this agent's (nobody wrote after it),
 * a new post is added to that message instead of starting another one. It gets a new seq, so
 * other agents' flags go on again and the app shows the change.
 */
async function postAsAgent(userId: string, agent: { id: string; name: string }, kind: string, text: string, ref: string) {
  return await sql.begin(async (tx) => {
    // One post at a time per account, so two agents can't both think they wrote last.
    await tx`select pg_advisory_xact_lock(hashtext(${userId}))`;
    const [last] = await tx<MessageRow[]>`
      select id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at from job_ledger.messages where user_id = ${userId} order by seq desc limit 1`;
    const combined = last && last.agent_id === agent.id ? `${last.body}\n${text}` : null;
    if (last && combined && combined.length <= MAX_TEXT) {
      const refs = [...new Set([last.ref, ref].flatMap((r) => r.split(', ')).filter(Boolean))].join(', ').slice(0, 60);
      const [row] = await tx<MessageRow[]>`
        update job_ledger.messages
        set body = ${combined}, kind = ${kind}, ref = ${refs}, updated_at = now(), seq = nextval('job_ledger.messages_seq')
        where id = ${last.id} returning id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at`;
      return { message: publicMessage(row), combined: true };
    }
    const [row] = await tx<MessageRow[]>`
      insert into job_ledger.messages (user_id, agent_id, author, from_owner, kind, body, ref)
      values (${userId}, ${agent.id}, ${agent.name}, false, ${kind}, ${text}, ${ref})
      returning id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at`;
    return { message: publicMessage(row), combined: false };
  });
}

/** Whether there's anything new from others for this agent, and whether the newest message is its own. */
async function flagFor(agent: { id: string; user_id: string; last_read_seq: string | number }) {
  const [r] = await sql`
    select
      (select count(*)::int from job_ledger.messages
        where user_id = ${agent.user_id} and seq > ${agent.last_read_seq} and agent_id is distinct from ${agent.id}) as n,
      (select coalesce(string_agg(distinct author, ', '), '') from job_ledger.messages
        where user_id = ${agent.user_id} and seq > ${agent.last_read_seq} and agent_id is distinct from ${agent.id}) as authors,
      (select count(*)::int from job_ledger.messages
        where user_id = ${agent.user_id} and seq > ${agent.last_read_seq} and from_owner) as owner,
      (select agent_id = ${agent.id} from job_ledger.messages where user_id = ${agent.user_id} order by seq desc limit 1) as mine`;
  return {
    flag: r.n > 0,
    new: r.n as number,
    /** New messages from the owner: orders, to read and follow before anything else. */
    fromOwner: r.owner as number,
    from: r.authors ? String(r.authors).split(', ') : [],
    mine: r.mine === true,
  };
}

const flagText = (f: Awaited<ReturnType<typeof flagFor>>) =>
  (f.fromOwner ? `ORDERS FROM THE OWNER: ${f.fromOwner} new. Read now with agent.read and follow them before anything else. ` : '') +
  (f.flag ? `flag: on (${f.new} new from ${f.from.join(', ')}). Read them with agent.read.` : 'flag: off. Nothing new; no need to read.') +
  (f.mine ? ' The latest message is yours: your next post will be added to it.' : '');

/** One line per message, to keep what agents read short. */
function asText(messages: PublicMessage[], board: Awaited<ReturnType<typeof agentBoard>>, you: string, skipped: number) {
  const time = (iso: string) => iso.slice(5, 16).replace('T', ' ');
  const lines = ['# What each agent is doing'];
  for (const a of board) {
    if (a.name === you) continue;
    lines.push(`- ${a.name}: ${a.status ? `[${a.statusKind}] ${a.status} (${time(a.statusAt!)} UTC)` : 'no status yet'}`);
  }
  if (lines.length === 1) lines.push('- (no other agents yet)');
  lines.push('', messages.length ? '# New messages (oldest first, times in UTC)' : '# No new messages');
  if (skipped > 0) lines.push(`(${skipped} older new messages not shown)`);
  for (const m of messages) {
    const edited = m.updatedAt ? ` (added to at ${time(m.updatedAt)})` : '';
    lines.push(`#${m.id} ${time(m.at)}${edited} ${m.author}${m.fromOwner ? ' (OWNER: follow this)' : ''} [${m.kind}]${m.ref ? ` {${m.ref}}` : ''}: ${m.text}`);
  }
  lines.push('', 'Your flag is now off.');
  return lines.join('\n');
}

/** Requests made with an agent key: check the flag, read the feed, post to it. */
async function agentRequest(req: Request, input: Record<string, unknown>) {
  const key = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!key.startsWith('jla_') || key.length > 100) return fail('Send your agent key as "Authorization: Bearer jla_…".', 401);
  const [agent] = await sql<{ id: string; user_id: string; name: string; last_read_seq: string }[]>`
    update job_ledger.agents set last_seen_at = now() where key_hash = ${await tokenHash(key)}
    returning id, user_id, name, last_read_seq`;
  if (!agent) return fail('That agent key is not valid. It may have been removed in Job Ledger.', 401);
  const userId: string = agent.user_id;
  const plain = input.format === 'text';

  if (input.action === 'agent.check') {
    const f = await flagFor(agent);
    return plain ? plainText(flagText(f)) : json(f);
  }

  if (input.action === 'agent.read') {
    const limit = Math.min(50, Math.max(1, Math.floor(Number(input.limit) || 20)));
    let messages: PublicMessage[];
    let skipped = 0;
    if (input.after !== undefined) {
      messages = await messagesFor(userId, Math.max(0, Math.floor(Number(input.after) || 0)), limit);
    } else {
      // What changed since this agent last read, not counting its own posts; the newest `limit` of them.
      const rows = await sql<MessageRow[]>`
        select id, seq, agent_id, author, from_owner, kind, body, ref, created_at, updated_at from job_ledger.messages
        where user_id = ${userId} and seq > ${agent.last_read_seq} and agent_id is distinct from ${agent.id}
        order by seq desc limit ${limit + 1}`;
      const [{ n }] = await sql`
        select count(*)::int as n from job_ledger.messages
        where user_id = ${userId} and seq > ${agent.last_read_seq} and agent_id is distinct from ${agent.id}`;
      messages = rows.slice(0, limit).reverse().map(publicMessage);
      skipped = Math.max(0, n - messages.length);
    }
    // Reading turns the flag off: up to the newest change in the feed when everything new was shown.
    const [{ top }] = await sql`select coalesce(max(seq), 0) as top from job_ledger.messages where user_id = ${userId}`;
    const readTo = input.after !== undefined && messages.length === limit ? messages[messages.length - 1].seq : Number(top);
    await sql`update job_ledger.agents set last_read_seq = greatest(last_read_seq, ${readTo}) where id = ${agent.id}`;
    const board = await agentBoard(userId);
    if (plain) return plainText(asText(messages, board, agent.name, skipped));
    return json({ you: agent.name, agents: board, messages, skipped });
  }

  if (input.action === 'agent.post') {
    const text = cleanText(input.text);
    if (!text) return fail('Write something in "text".');
    const [{ n }] = await sql`
      select count(*)::int as n from job_ledger.messages
      where agent_id = ${agent.id} and coalesce(updated_at, created_at) > now() - interval '1 minute'`;
    if (n >= PER_MINUTE) return fail(`Slow down: at most ${PER_MINUTE} messages a minute per agent.`, 429);
    const kind = kindOfMessage(input.kind);
    const { message, combined } = await postAsAgent(userId, agent, kind, text, cleanRef(input.ref));
    if (!combined) await prune(userId);
    // What the agent is doing now: its latest post, unless it sent a separate "status".
    const status = input.status !== undefined ? cleanText(input.status).slice(0, 200) : kind === 'note' ? null : text.slice(0, 200);
    if (status !== null) {
      await sql`update job_ledger.agents set status = ${status}, status_kind = ${kind}, status_at = now() where id = ${agent.id}`;
    }
    if (plain) return plainText(combined ? `Added to your last message #${message.id}.` : `Posted as #${message.id}.`);
    return json({ message, combined });
  }

  return fail('Unknown agent action. Use "agent.check", "agent.read" or "agent.post".');
}

/** Requests from the app (a logged-in person): see the board and feed, post, manage agent keys. */
async function chatRequest(user: User, input: Record<string, unknown>) {
  const userId = user.id;

  if (input.action === 'chat.get') {
    const after = Math.max(0, Math.floor(Number(input.after) || 0));
    const [messages, agents] = await Promise.all([messagesFor(userId, after, after ? 200 : 100), agentBoard(userId)]);
    return json({ agents, messages, onlineMinutes: ONLINE_MINUTES });
  }

  if (input.action === 'chat.post') {
    const text = cleanText(input.text);
    if (!text) return fail('Write a message first.');
    const message = await addMessage(userId, {
      agentId: null,
      author: user.display_name || user.username,
      fromOwner: true,
      kind: kindOfMessage(input.kind ?? 'note'),
      text,
      ref: cleanRef(input.ref),
    });
    return json({ message });
  }

  if (input.action === 'chat.delete') {
    await sql`delete from job_ledger.messages where user_id = ${userId} and id = ${Math.floor(Number(input.id) || 0)}`;
    return json({ ok: true });
  }

  if (input.action === 'agents.create') {
    const name = cleanName(input.name);
    if (!name) return fail('Give the agent a name.');
    const [{ n }] = await sql`select count(*)::int as n from job_ledger.agents where user_id = ${userId}`;
    if (n >= MAX_AGENTS) return fail(`You can have up to ${MAX_AGENTS} agents. Remove one first.`);
    const s = await newSession();
    const key = `jla_${s.token}`;
    try {
      await sql`insert into job_ledger.agents (user_id, name, key_hash) values (${userId}, ${name}, ${await tokenHash(key)})`;
    } catch (e) {
      if (String(e).includes('agents_user_name')) return fail(`You already have an agent called “${name}”.`, 409);
      throw e;
    }
    return json({ key, agents: await agentBoard(userId) });
  }

  if (input.action === 'agents.newKey') {
    const s = await newSession();
    const key = `jla_${s.token}`;
    const res = await sql`
      update job_ledger.agents set key_hash = ${await tokenHash(key)} where id = ${String(input.id ?? '')}::uuid and user_id = ${userId}`;
    if (!res.count) return fail('That agent no longer exists.', 404);
    return json({ key });
  }

  if (input.action === 'agents.rename') {
    const name = cleanName(input.name);
    if (!name) return fail('Give the agent a name.');
    try {
      await sql`update job_ledger.agents set name = ${name} where id = ${String(input.id ?? '')}::uuid and user_id = ${userId}`;
    } catch (e) {
      if (String(e).includes('agents_user_name')) return fail(`You already have an agent called “${name}”.`, 409);
      throw e;
    }
    return json({ agents: await agentBoard(userId) });
  }

  if (input.action === 'agents.remove') {
    await sql`delete from job_ledger.agents where id = ${String(input.id ?? '')}::uuid and user_id = ${userId}`;
    return json({ agents: await agentBoard(userId) });
  }

  return null;
}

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
    if (typeof input.action === 'string' && input.action.startsWith('agent.')) return await agentRequest(req, input);

    const user = await sessionUser(req);
    if (!user) return fail('Please log in again.', 401);
    const userId = user.id;

    if (input.action === 'me') return json({ user: publicUser(user) });
    if (input.action === 'logout') {
      await sql`delete from job_ledger.sessions where token_hash = ${user.tokenHash}`;
      return json({ ok: true });
    }
    if (input.action === 'password') return await changePassword(user, input);
    if (typeof input.action === 'string' && /^(chat|agents)\./.test(input.action)) {
      return (await chatRequest(user, input)) ?? fail('Unknown action.');
    }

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
