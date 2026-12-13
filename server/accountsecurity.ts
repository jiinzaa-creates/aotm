/**
 * Password change, recovery codes and a password reset without email.
 *
 * Three promises:
 *   * a recovery code is stored as its SHA-256 only, and it works once;
 *   * every refusal of a reset looks the same, so the form is not an oracle for
 *     which names exist, who has codes, or who is banned;
 *   * no password and no code is ever written to a log, an audit row or a
 *     response other than the one that shows a fresh set to its owner.
 */
import { randomInt, timingSafeEqual } from 'node:crypto';
import { all, audit, one, run, tx } from './db.ts';
import { now, sha256 } from './core.ts';
import { HttpError } from './errors.ts';
import { banIsActive, findUserByName, hashPassword, type UserRow } from './auth.ts';
import { forceDisconnect } from './hub.ts';
import { logger } from './logger.ts';

/** No 0/O or 1/I: a code read off paper must not be ambiguous. */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const GROUPS = 4;
const GROUP_LEN = 4;
export const RECOVERY_CODE_COUNT = 8;
export const RECOVERY_CODE_LENGTH = GROUPS * GROUP_LEN;

/** One sentence for every refusal: unknown name, no codes, wrong, used, banned. */
export const RESET_REFUSED_MESSAGE = 'That username and recovery code do not match.';

/** A real digest of a value no one can guess, used to keep the refusal path warm. */
const DUMMY_HASH = sha256(`no-such-recovery-code:${'0'.repeat(32)}`);

export interface RecoveryStatus {
  total: number;
  remaining: number;
  createdAt: number | null;
}

/** Uppercase letters and digits only; dashes and spaces are for reading. */
export function normalizeRecoveryCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (raw.length !== RECOVERY_CODE_LENGTH) return null;
  for (const ch of raw) if (!CODE_ALPHABET.includes(ch)) return null;
  return raw;
}

export function formatRecoveryCode(code: string): string {
  const groups: string[] = [];
  for (let i = 0; i < code.length; i += GROUP_LEN) groups.push(code.slice(i, i + GROUP_LEN));
  return groups.join('-');
}

/** A digest of the normalized code. The plaintext never reaches the database. */
export function hashRecoveryCode(code: string): string {
  return sha256(`recovery-code:${code}`);
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

function makeCode(): string {
  let code = '';
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  return code;
}

/** Codes for this account, in their reading form, for the one response that shows them. */
export function createRecoveryCodes(userId: string, at = now()): string[] {
  const raw: string[] = [];
  const seen = new Set<string>();
  while (raw.length < RECOVERY_CODE_COUNT) {
    const code = makeCode();
    if (seen.has(code)) continue;
    seen.add(code);
    raw.push(code);
  }
  const hashes = raw.map(hashRecoveryCode);
  tx(() => {
    run('DELETE FROM recovery_codes WHERE user_id = ?', userId);
    for (const hash of hashes) {
      run(
        'INSERT INTO recovery_codes (user_id, code_hash, created_at, used_at) VALUES (?, ?, ?, NULL)',
        userId,
        hash,
        at,
      );
    }
    // The count is the fact worth keeping: never a code, never a hash.
    audit(null, 'auth.recovery_codes_created', { userId, count: hashes.length });
  });
  logger.info('auth_recovery_codes_created', { userId, count: hashes.length });
  return raw.map(formatRecoveryCode);
}

/** Counts only. A code or a hash must never leave the server through this call. */
export function recoveryStatus(userId: string): RecoveryStatus {
  const rows = all<{ created_at: number; used_at: number | null }>(
    'SELECT created_at, used_at FROM recovery_codes WHERE user_id = ?',
    userId,
  );
  const remaining = rows.filter((row) => row.used_at === null).length;
  const createdAt = rows.reduce<number | null>((latest, row) => (latest === null || row.created_at > latest ? row.created_at : latest), null);
  return { total: rows.length, remaining, createdAt };
}

/** A refused current password is audited without the value that was tried. */
export function refusePasswordChange(user: UserRow, ip: string): never {
  audit(null, 'auth.password_change_refused', { userId: user.id, username: user.username, ip });
  throw new HttpError(401, 'Wrong password.', 'bad_credentials');
}

/**
 * Rehash, keep the session that made the request, end the rest. Sockets are per
 * character, so every character of the account is closed; the current tab
 * reconnects with the cookie it still holds.
 */
export function changePassword(
  user: UserRow,
  currentToken: string | null,
  newPassword: string,
  ip: string,
): { sessionsEnded: number } {
  const passHash = hashPassword(newPassword);
  const keep = currentToken ? sha256(currentToken) : null;
  const sessionsEnded = tx(() => {
    run('UPDATE users SET pass_hash = ? WHERE id = ?', passHash, user.id);
    const ended = keep
      ? run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', user.id, keep).changes
      : run('DELETE FROM sessions WHERE user_id = ?', user.id).changes;
    audit(null, 'auth.password_changed', { userId: user.id, username: user.username, ip, sessionsEnded: ended });
    return ended;
  });
  const kicked = disconnectCharacters(user.id);
  logger.info('auth_password_changed', { userId: user.id, sessionsEnded, charactersClosed: kicked });
  return { sessionsEnded };
}

/** Close live sockets for the account without touching their character state. */
function disconnectCharacters(userId: string): number {
  const chars = all<{ id: string }>('SELECT id FROM characters WHERE user_id = ?', userId);
  for (const row of chars) forceDisconnect(row.id);
  return chars.length;
}

/**
 * A code, a new password, no session. Every refusal is the same 401 with the
 * same words, and the audit row never says which of the five reasons fired.
 */
export function resetPassword(
  username: string,
  code: string,
  newPassword: string,
  ip: string,
): { sessionsEnded: number } {
  const user = findUserByName(username);
  const normalized = normalizeRecoveryCode(code);
  const rows = user
    ? all<{ code_hash: string }>('SELECT code_hash FROM recovery_codes WHERE user_id = ? AND used_at IS NULL', user.id)
    : [];
  const target = normalized ? hashRecoveryCode(normalized) : DUMMY_HASH;
  let match: { code_hash: string } | undefined;
  for (const row of rows) if (sameHash(row.code_hash, target)) match = row;

  const refused = (): never => {
    audit(null, 'auth.reset_refused', { username: username.trim().slice(0, 64).toLowerCase(), ip });
    throw new HttpError(401, RESET_REFUSED_MESSAGE, 'reset_refused');
  };

  if (!user || !normalized || banIsActive(user) || !match) refused();

  const at = now();
  const passHash = hashPassword(newPassword);
  const sessionsEnded = tx(() => {
    // The `used_at IS NULL` guard makes a second attempt with the same code fail
    // even if two requests race: only one update can change a row.
    const spent = run(
      'UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
      at,
      user!.id,
      match!.code_hash,
    );
    if (spent.changes !== 1) refused();
    run('UPDATE users SET pass_hash = ? WHERE id = ?', passHash, user!.id);
    const ended = run('DELETE FROM sessions WHERE user_id = ?', user!.id).changes;
    audit(null, 'auth.reset_password', { userId: user!.id, username: user!.username, ip, sessionsEnded: ended });
    return ended;
  });
  const kicked = disconnectCharacters(user!.id);
  logger.warn('auth_password_reset', { userId: user!.id, sessionsEnded, charactersClosed: kicked });
  return { sessionsEnded };
}

/** True when the account has at least one unspent code; used by the status panel. */
export function hasUnusedRecoveryCode(userId: string): boolean {
  const row = one<{ n: number }>(
    'SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL',
    userId,
  );
  return Number(row?.n ?? 0) > 0;
}
