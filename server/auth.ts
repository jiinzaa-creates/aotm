/** Account + session security. Passwords via scrypt, sessions stored as SHA-256. */
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { one, run } from './db.ts';
import { now, randomToken, sha256, uid } from './core.ts';
import { config } from './config.ts';
import { seedNotesSeen } from './game/notes.ts';
import { isUniqueViolation } from './game/names.ts';
import { HttpError } from './errors.ts';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;
export const SESSION_TTL_SECONDS = config.sessionTtlHours * 60 * 60;
const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;
/* Refresh a session at most once an hour, or halfway through a shorter lifetime. */
const SESSION_REFRESH_AFTER_MS = Math.min(60 * 60 * 1000, SESSION_TTL_MS / 2);

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  try {
    const salt = Buffer.from(saltB64!, 'base64');
    const expected = Buffer.from(keyB64!, 'base64');
    const actual = scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** A valid hash of a value no one knows, so an unknown name does the same scrypt work. */
const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('hex'));

/**
 * Check a sign-in password without a fast path for unknown names. The caller must
 * still refuse when no user row was found.
 */
export function loginPasswordMatches(user: UserRow | undefined, password: string): boolean {
  const ok = verifyPassword(password, user ? user.pass_hash : DUMMY_PASSWORD_HASH);
  return user !== undefined && ok;
}

export type UserRole = 'player' | 'admin';

export interface UserRow {
  id: string;
  username: string;
  username_lower: string;
  pass_hash: string;
  active_char: string | null;
  role: UserRole;
  created_at: number;
  banned_at: number | null;
  banned_until: number | null;
  ban_reason: string | null;
  banned_by: string | null;
  /** When the player attested they are 13 or older. NULL means not asked yet. */
  age_confirmed_at: number | null;
}

/**
 * A ban is live while it has no expiry, or until its expiry passes. Expiry is a
 * timestamp rather than a job: no sweeper has to run for a temporary ban to end.
 */
export function banIsActive(row: { banned_at: number | null; banned_until: number | null }, at = now()): boolean {
  if (!row.banned_at) return false;
  return row.banned_until === null || row.banned_until > at;
}

export function findUserByName(username: string): UserRow | undefined {
  return one<UserRow>('SELECT * FROM users WHERE username_lower = ?', String(username ?? '').normalize('NFC').trim().toLowerCase());
}

/**
 * Creates an account. `ageConfirmedAt` is the moment the player ticked the
 * thirteen-or-older box, or null when the caller has no attestation to record.
 * No date of birth is stored: the timestamp is the whole of the age data.
 */
export function createUser(username: string, password: string, ageConfirmedAt: number | null): UserRow {
  const id = uid();
  try {
    run(
      `INSERT INTO users (id, username, username_lower, pass_hash, active_char, created_at, age_confirmed_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      id,
      username,
      String(username ?? '').normalize('NFC').trim().toLowerCase(),
      hashPassword(password),
      now(),
      ageConfirmedAt,
    );
  } catch (error) {
    // The unique index is the last word on a simultaneous registration race.
    if (isUniqueViolation(error)) {
      throw new HttpError(
        409,
        'That username cannot be used. Sign in if it is yours, or choose another.',
        'username_taken',
      );
    }
    throw error;
  }
  // A first-day account is not greeted by a backlog of changes that predate it.
  // Its seen marker starts at the newest note; the archive stays readable.
  seedNotesSeen(id);
  return one<UserRow>('SELECT * FROM users WHERE id = ?', id)!;
}

/**
 * Records the age attestation for an account that does not have one yet. The
 * first answer wins and a second call changes nothing, so the prompt can be
 * posted twice without rewriting when the player first agreed.
 */
export function confirmAge(userId: string, at = now()): boolean {
  const row = one<{ age_confirmed_at: number | null }>('SELECT age_confirmed_at FROM users WHERE id = ?', userId);
  if (!row) return false;
  if (row.age_confirmed_at !== null) return true;
  run('UPDATE users SET age_confirmed_at = ? WHERE id = ? AND age_confirmed_at IS NULL', at, userId);
  return true;
}

/** True once the account has attested it belongs to someone 13 or older. */
export function ageConfirmed(userId: string): boolean {
  const row = one<{ age_confirmed_at: number | null }>('SELECT age_confirmed_at FROM users WHERE id = ?', userId);
  return Boolean(row && row.age_confirmed_at !== null);
}

export function createSession(userId: string): string {
  const token = randomToken();
  run(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    sha256(token),
    userId,
    now(),
    now() + SESSION_TTL_MS,
  );
  return token;
}

export interface SessionInfo {
  userId: string;
  username: string;
  activeChar: string | null;
  role: UserRole;
  /** True when this read extended the session, so the cookie must slide too. */
  renewed: boolean;
}

export function readSession(token: string): SessionInfo | null {
  const row = one<{
    user_id: string;
    expires_at: number;
    username: string;
    active_char: string | null;
    role: UserRole;
    banned_at: number | null;
    banned_until: number | null;
  }>(
    `SELECT s.user_id, s.expires_at, u.username, u.active_char, u.role, u.banned_at, u.banned_until
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    sha256(token),
  );
  if (!row) return null;
  const at = now();
  if (row.expires_at < at) {
    run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
    return null;
  }
  // A ban ends every session the account had, including the request carrying
  // this cookie: the session row is removed the moment it is presented.
  if (banIsActive(row)) {
    run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
    return null;
  }
  // Sliding expiry: extend the row and tell HTTP to renew the browser cookie.
  let renewed = false;
  if (row.expires_at - at < SESSION_TTL_MS - SESSION_REFRESH_AFTER_MS) {
    run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', at + SESSION_TTL_MS, sha256(token));
    renewed = true;
  }
  return { userId: row.user_id, username: row.username, activeChar: row.active_char, role: row.role, renewed };
}

export function destroySession(token: string): void {
  run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
}

export function setActiveCharacter(userId: string, charId: string | null): void {
  run('UPDATE users SET active_char = ? WHERE id = ?', charId, userId);
}

export function purgeExpiredSessions(): number {
  return run('DELETE FROM sessions WHERE expires_at < ?', now()).changes;
}

/* --------------------------------------------------------------- limits --- */

export function validUsername(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 3 || trimmed.length > 20) return 'Username must be 3-20 characters.';
  if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) return 'Username may only contain letters, numbers and underscore.';
  return null;
}

export function validPassword(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 200) return 'Password is too long.';
  return null;
}
