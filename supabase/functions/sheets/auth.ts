// Username + password accounts: validation, password hashing and session tokens.
// Plain WebCrypto, so it runs the same in Deno (the server) and Node (the tests).

/** PBKDF2-SHA256 rounds for new passwords. Stored with each hash, so it can be raised later. */
export const ITERATIONS = 600_000;
export const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;

/** Lowercase letters, digits, dots, dashes and underscores; 3 to 30 characters; starts with a letter or digit. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,29}$/;

export function normalizeUsername(input: unknown): string {
  return String(input ?? '').trim().toLowerCase();
}

/** Returns a message for the person, or null when the username is fine. */
export function usernameProblem(username: string): string | null {
  if (username.length < 3) return 'Use a username of at least 3 characters.';
  if (username.length > 30) return 'Use a username of at most 30 characters.';
  if (!USERNAME.test(username)) return 'Use only letters, numbers, dots, dashes and underscores, starting with a letter or number.';
  return null;
}

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return `Use a password of at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD) return `Use a password of at most ${MAX_PASSWORD} characters.`;
  return null;
}

const enc = new TextEncoder();

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** Stored form: pbkdf2-sha256$<iterations>$<salt>$<hash>, base64. */
export async function hashPassword(password: string, iterations = ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${b64(salt)}$${b64(hash)}`;
}

/** Compares in constant time. A malformed stored value never matches. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split('$');
  const iterations = Number(iter);
  if (scheme !== 'pbkdf2-sha256' || !Number.isInteger(iterations) || iterations < 1 || !salt || !hash) return false;
  const expected = unb64(hash);
  const actual = await pbkdf2(password, unb64(salt), iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

/** A hash of a random password, used to spend the same time when the username doesn't exist. */
let dummy: Promise<string> | null = null;
export const dummyHash = () => (dummy ??= hashPassword(crypto.randomUUID()));

/** A new session token (given to the browser) and its hash (the only form the server stores). */
export async function newSession(): Promise<{ token: string; hash: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = b64(bytes).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return { token, hash: await tokenHash(token) };
}

export async function tokenHash(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(token)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}
