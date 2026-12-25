import { describe, expect, it } from 'vitest';
import { hashPassword, newSession, normalizeUsername, passwordProblem, tokenHash, usernameProblem, verifyPassword } from './auth';

describe('usernames', () => {
  it('normalizes to trimmed lowercase', () => {
    expect(normalizeUsername('  Asif.H ')).toBe('asif.h');
  });
  it('accepts simple names and rejects odd ones', () => {
    expect(usernameProblem('asif_h-1.x')).toBeNull();
    expect(usernameProblem('ab')).toMatch(/at least 3/);
    expect(usernameProblem('a'.repeat(31))).toMatch(/at most 30/);
    expect(usernameProblem('_asif')).toMatch(/only letters/);
    expect(usernameProblem('as if')).toMatch(/only letters/);
    expect(usernameProblem('asif@x')).toMatch(/only letters/);
  });
});

describe('passwords', () => {
  it('needs 8 to 200 characters', () => {
    expect(passwordProblem('1234567')).toMatch(/at least 8/);
    expect(passwordProblem('12345678')).toBeNull();
    expect(passwordProblem('x'.repeat(201))).toMatch(/at most 200/);
    expect(passwordProblem(undefined)).toMatch(/at least 8/);
  });

  it('hashes with a fresh salt and verifies only the right password', async () => {
    const a = await hashPassword('correct horse', 1000);
    const b = await hashPassword('correct horse', 1000);
    expect(a).not.toBe(b);
    expect(a.startsWith('pbkdf2-sha256$1000$')).toBe(true);
    expect(await verifyPassword('correct horse', a)).toBe(true);
    expect(await verifyPassword('correct horsf', a)).toBe(false);
    expect(await verifyPassword('correct horse', 'garbage')).toBe(false);
  });
});

describe('sessions', () => {
  it('stores only a hash of the token', async () => {
    const s = await newSession();
    expect(s.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.hash).toBe(await tokenHash(s.token));
    expect(s.hash).not.toContain(s.token);
  });
});
