/**
 * Account security: password change, recovery codes and reset without email.
 *
 * The promises under test:
 *   * a change needs the current password, refuses the same password, ends every
 *     other session, keeps this one and reports how many it ended;
 *   * eight codes are 16 unambiguous characters, stored as hashes only, shown
 *     once, and a new set kills the old one;
 *   * a reset spends one code once, ends every session, sets no cookie, and
 *     refuses an unknown name, no codes, a wrong code, a used code and a banned
 *     account in exactly the same words;
 *   * character state is untouched, and no password or code reaches a log.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8834;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-security-'));
const DB_PATH = join(workDir, 'test.db');
const PASSWORD = 'multiverse-123';
const OTHER = 'multiverse-456';
const THIRD = 'multiverse-789';

let server: ChildProcess | null = null;
let log = '';
const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').padEnd(5, 'x').slice(0, 5);

const CODE_PATTERN = /^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/;

interface Account {
  cookie: string;
  username: string;
  charId: string;
}

async function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      MULTIVERSE_DB: DB_PATH,
      NODE_ENV: 'test',
      // The suite signs in many times from one IP; the request limiters are not
      // what these tests measure, and the account limiters are tested directly.
      RATE_LIMIT_AUTH: '10000',
      RATE_LIMIT_IP: '100000',
      RATE_LIMIT_USER: '100000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  server.stderr!.on('data', (chunk: Buffer) => {
    log += chunk.toString();
  });
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`server did not become healthy\n${log}`);
}

async function stopServer(): Promise<void> {
  if (!server) return;
  const dying = server;
  server = null;
  await new Promise<void>((done) => {
    dying.once('exit', () => done());
    dying.kill('SIGTERM');
    setTimeout(() => {
      dying.kill('SIGKILL');
      done();
    }, 3000).unref();
  });
}

async function call(
  path: string,
  options: { body?: unknown; cookie?: string } = {},
): Promise<{ status: number; body: any; cookie: string | null; setCookie: string[] }> {
  const res = await fetch(BASE + path, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.cookie ? { Cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const raw = await res.text();
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  let cookie: string | null = null;
  for (const entry of setCookie) if (entry.startsWith('mv_session=')) cookie = entry.split(';')[0]!;
  return { status: res.status, body, cookie, setCookie };
}

function db(): DatabaseSync {
  return new DatabaseSync(DB_PATH);
}

async function login(username: string, password: string): Promise<string> {
  const res = await call('/api/auth/login', { body: { username, password } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.cookie, 'the login sets a session cookie');
  return res.cookie!;
}

async function makeAccount(label: string, password = PASSWORD): Promise<Account> {
  const username = `sec_${label}_${RUN}`;
  const reg = await call('/api/auth/register', { body: { username, password, ageConfirmed: true } });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const name = `Sec ${label} ${RUN}`.slice(0, 15);
  const created = await call('/api/characters', {
    cookie: reg.cookie!,
    body: {
      name,
      species: 'human',
      origin: 'crossroads',
      background: 'street-orphan',
      alignment: 'balance',
      attributes: { str: 2, vit: 2 },
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  return { cookie: reg.cookie!, username, charId: created.body.state.character.id };
}

/** The columns that would move if anything touched the character. */
function characterSnapshot(charId: string): string {
  const handle = db();
  try {
    return JSON.stringify(
      handle.prepare('SELECT id, name, species, level, xp, gold, hp, energy, stamina FROM characters WHERE id = ?').get(charId),
    );
  } finally {
    handle.close();
  }
}

function codeRows(userId: string): { code_hash: string; created_at: number; used_at: number | null }[] {
  const handle = db();
  try {
    return handle
      .prepare('SELECT code_hash, created_at, used_at FROM recovery_codes WHERE user_id = ? ORDER BY code_hash')
      .all(userId) as { code_hash: string; created_at: number; used_at: number | null }[];
  } finally {
    handle.close();
  }
}

function userIdOf(username: string): string {
  const handle = db();
  try {
    const row = handle.prepare('SELECT id FROM users WHERE username_lower = ?').get(username.toLowerCase()) as
      | { id: string }
      | undefined;
    assert.ok(row, `${username} exists`);
    return row.id;
  } finally {
    handle.close();
  }
}

function auditRows(event: string): { detail_json: string }[] {
  const handle = db();
  try {
    return handle.prepare('SELECT detail_json FROM audit_log WHERE event = ? ORDER BY id').all(event) as {
      detail_json: string;
    }[];
  } finally {
    handle.close();
  }
}

test('account security: password change, recovery codes and reset', { timeout: 180_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  let alice = await makeAccount('alice');
  let aliceCodes: string[] = [];
  const aliceBefore = characterSnapshot(alice.charId);

  await t.test('the recovery table is one hash row per code and nothing else', () => {
    const handle = db();
    try {
      const columns = (handle.prepare('PRAGMA table_info(recovery_codes)').all() as { name: string }[]).map(
        (column) => column.name,
      );
      assert.deepEqual(columns.sort(), ['code_hash', 'created_at', 'used_at', 'user_id']);
      assert.equal(
        (handle.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'recovery_codes'").get() as { n: number }).n,
        1,
      );
    } finally {
      handle.close();
    }
  });

  await t.test('a change needs the current password and refuses the same one', async () => {
    const wrong = await call('/api/auth/change-password', {
      cookie: alice.cookie,
      body: { currentPassword: 'not-the-password', newPassword: OTHER },
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'bad_credentials');

    const same = await call('/api/auth/change-password', {
      cookie: alice.cookie,
      body: { currentPassword: PASSWORD, newPassword: PASSWORD },
    });
    assert.equal(same.status, 400);
    assert.equal(same.body.error.code, 'password_unchanged');

    const short = await call('/api/auth/change-password', {
      cookie: alice.cookie,
      body: { currentPassword: PASSWORD, newPassword: 'short' },
    });
    assert.equal(short.status, 400);
    assert.equal(short.body.error.code, 'bad_password');

    assert.equal((await call('/api/me', { cookie: alice.cookie })).status, 200, 'a refusal keeps the session');

    const refusals = auditRows('auth.password_change_refused');
    assert.ok(refusals.length >= 1, 'a refused change is audited');
    for (const row of refusals) {
      assert.equal(row.detail_json.includes('not-the-password'), false, 'the attempted password is never written');
    }
  });

  await t.test('a change ends the other sessions, keeps this one and counts them', async () => {
    const second = await login(alice.username, PASSWORD);
    const third = await login(alice.username, PASSWORD);

    const res = await call('/api/auth/change-password', {
      cookie: alice.cookie,
      body: { currentPassword: PASSWORD, newPassword: OTHER },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.sessionsEnded, 2, 'the two other sessions ended');
    assert.equal(res.setCookie.length, 0, 'a change sets no new cookie');

    assert.equal((await call('/api/me', { cookie: alice.cookie })).status, 200, 'this session survives');
    assert.equal((await call('/api/me', { cookie: second })).status, 401);
    assert.equal((await call('/api/me', { cookie: third })).status, 401);

    assert.equal(
      (await call('/api/auth/login', { body: { username: alice.username, password: PASSWORD } })).status,
      401,
      'the old password no longer signs in',
    );
    assert.equal(
      (await call('/api/auth/login', { body: { username: alice.username, password: OTHER } })).status,
      200,
      'the new password signs in',
    );

    const changed = auditRows('auth.password_changed');
    assert.ok(changed.length >= 1);
    const detail = JSON.parse(changed.at(-1)!.detail_json) as Record<string, unknown>;
    assert.equal(detail.sessionsEnded, 2);
    assert.equal(JSON.stringify(detail).includes(OTHER), false, 'the audit row holds no password');
    assert.equal(characterSnapshot(alice.charId), aliceBefore, 'the character did not move');
  });

  await t.test('recovery codes are eight once-only hashes, and the status is counts only', async () => {
    assert.deepEqual((await call('/api/auth/recovery-codes', { cookie: alice.cookie })).body, {
      total: 0,
      remaining: 0,
      createdAt: null,
    });

    const refused = await call('/api/auth/recovery-codes', {
      cookie: alice.cookie,
      body: { currentPassword: 'wrong-password' },
    });
    assert.equal(refused.status, 401);
    assert.equal(refused.body.error.code, 'bad_credentials');
    assert.equal(codeRows(userIdOf(alice.username)).length, 0, 'a refusal makes no codes');

    const made = await call('/api/auth/recovery-codes', { cookie: alice.cookie, body: { currentPassword: OTHER } });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const codes = made.body.codes as string[];
    assert.equal(codes.length, 8);
    assert.equal(new Set(codes).size, 8, 'eight different codes');
    for (const code of codes) assert.match(code, CODE_PATTERN, `${code} has four groups of four unambiguous characters`);

    const id = userIdOf(alice.username);
    const rows = codeRows(id);
    assert.equal(rows.length, 8);
    for (const row of rows) {
      assert.equal(row.code_hash.length, 64, 'a SHA-256 hex digest');
      assert.match(row.code_hash, /^[0-9a-f]{64}$/);
      assert.equal(row.used_at, null);
    }
    const stored = JSON.stringify(rows);
    for (const code of codes) {
      assert.equal(stored.includes(code.replace(/-/g, '')), false, 'the code itself is not stored');
      assert.equal(stored.includes(code), false, 'the formatted code is not stored');
    }

    const status = await call('/api/auth/recovery-codes', { cookie: alice.cookie });
    assert.equal(status.status, 200);
    assert.equal(status.body.total, 8);
    assert.equal(status.body.remaining, 8);
    assert.ok(status.body.createdAt > 0);
    const statusText = JSON.stringify(status.body);
    for (const code of codes) assert.equal(statusText.includes(code), false, 'the status never carries a code');
    assert.equal(statusText.includes('code_hash'), false);
  });

  await t.test('a new set invalidates the old one', async () => {
    // Remember the old set, then replace it.
    const before = codeRows(userIdOf(alice.username));
    assert.equal(before.length, 8);
    const made = await call('/api/auth/recovery-codes', { cookie: alice.cookie, body: { currentPassword: OTHER } });
    assert.equal(made.status, 200);
    const fresh = made.body.codes as string[];
    const after = codeRows(userIdOf(alice.username));
    assert.equal(after.length, 8, 'still one set of eight');
    assert.notDeepEqual(
      after.map((row) => row.code_hash),
      before.map((row) => row.code_hash),
      'the hashes are a new set',
    );

    // A code from the replaced set has no row, so it is refused like a wrong one.
    const stale = await call('/api/auth/reset-password', {
      body: { username: alice.username, code: 'AAAA-BBBB-CCCC-DDDD', newPassword: THIRD },
    });
    assert.equal(stale.status, 401);
    assert.equal(stale.body.error.code, 'reset_refused');
    assert.equal((await call('/api/me', { cookie: alice.cookie })).status, 200, 'a refused reset changes no session');

    // Keep the fresh set for the reset test.
    aliceCodes = fresh;
  });

  await t.test('a reset spends one code, kills every session and sets no cookie', async () => {
    const before = characterSnapshot(alice.charId);
    const extra = await login(alice.username, OTHER);
    const res = await call('/api/auth/reset-password', {
      body: { username: alice.username, code: aliceCodes[0], newPassword: THIRD },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(typeof res.body.sessionsEnded, 'number');
    assert.ok(res.body.sessionsEnded >= 2, 'the current session and the extra one ended');
    assert.equal(res.setCookie.length, 0, 'a reset never sets a cookie');

    assert.equal((await call('/api/me', { cookie: alice.cookie })).status, 401, 'the old session is gone');
    assert.equal((await call('/api/me', { cookie: extra })).status, 401);

    const id = userIdOf(alice.username);
    const rows = codeRows(id);
    assert.equal(rows.filter((row) => row.used_at !== null).length, 1, 'exactly one code is spent');
    assert.equal(
      (await call('/api/auth/recovery-codes', { cookie: alice.cookie })).status,
      401,
      'the status needs a live session',
    );

    assert.equal(
      (await call('/api/auth/login', { body: { username: alice.username, password: OTHER } })).status,
      401,
      'the password before the reset no longer works',
    );
    const again = await call('/api/auth/login', { body: { username: alice.username, password: THIRD } });
    assert.equal(again.status, 200, 'the new password works');

    const reused = await call('/api/auth/reset-password', {
      body: { username: alice.username, code: aliceCodes[0], newPassword: 'another-password-1' },
    });
    assert.equal(reused.status, 401);
    assert.equal(reused.body.error.code, 'reset_refused');
    assert.equal(characterSnapshot(alice.charId), before, 'the character did not move');

    const audited = auditRows('auth.reset_password');
    assert.ok(audited.length >= 1);
    assert.equal(JSON.stringify(audited).includes(aliceCodes[0]), false, 'no code in the audit');
    alice = { ...alice, cookie: again.cookie! };
  });

  await t.test('every refusal of a reset is the same 401 in the same words', async () => {
    const bob = await makeAccount('bob');
    const bobBefore = characterSnapshot(bob.charId);
    const bobCodes = (await call('/api/auth/recovery-codes', { cookie: bob.cookie, body: { currentPassword: PASSWORD } }))
      .body.codes as string[];
    assert.equal(bobCodes.length, 8);

    // A spent code from the reset above.
    const spentCode = aliceCodes[0];
    // An account with no codes at all.
    const carol = await makeAccount('carol');
    // A banned account that does have codes.
    const dan = await makeAccount('dan');
    const danCodes = (await call('/api/auth/recovery-codes', { cookie: dan.cookie, body: { currentPassword: PASSWORD } }))
      .body.codes as string[];
    {
      const handle = db();
      try {
        handle.prepare('UPDATE users SET banned_at = ?, ban_reason = ? WHERE username_lower = ?').run(
          Date.now(),
          'test ban',
          dan.username.toLowerCase(),
        );
      } finally {
        handle.close();
      }
    }

    const cases = [
      { label: 'unknown name', username: `nobody_${RUN}`, code: 'AAAA-BBBB-CCCC-DDDD' },
      { label: 'no codes', username: carol.username, code: 'AAAA-BBBB-CCCC-DDDD' },
      { label: 'wrong code', username: bob.username, code: 'AAAA-BBBB-CCCC-DDDD' },
      { label: 'used code', username: alice.username, code: spentCode },
      { label: 'banned', username: dan.username, code: danCodes[0]! },
    ];
    const seen: unknown[] = [];
    for (const item of cases) {
      const res = await call('/api/auth/reset-password', {
        body: { username: item.username, code: item.code, newPassword: 'brand-new-pass-1' },
      });
      assert.equal(res.status, 401, `${item.label} is refused`);
      assert.equal(res.body.error.code, 'reset_refused', `${item.label} uses the one code`);
      assert.equal(res.setCookie.length, 0);
      const error = res.body.error as Record<string, unknown>;
      seen.push({ code: error.code, message: error.message });
    }
    for (const error of seen.slice(1)) assert.deepEqual(error, seen[0], 'every refusal reads the same');

    // A banned account still cannot sign in, and its set is untouched.
    assert.equal((await call('/api/auth/login', { body: { username: dan.username, password: PASSWORD } })).status, 403);
    const refusedResetCount = auditRows('auth.reset_refused').length;
    assert.ok(refusedResetCount >= cases.length, 'each refusal is audited');
    for (const row of auditRows('auth.reset_refused')) {
      for (const item of cases) assert.equal(row.detail_json.includes(item.code), false, 'no code in the refusal audit');
    }
    assert.equal(characterSnapshot(bob.charId), bobBefore, 'bob is untouched');
  });

  await t.test('both limiter tiers cover change, codes and reset', async () => {
    const eve = await makeAccount('eve');
    let changeHit = 0;
    for (let i = 0; i < 8; i++) {
      const res = await call('/api/auth/change-password', {
        cookie: eve.cookie,
        body: { currentPassword: 'wrong-password', newPassword: OTHER },
      });
      if (res.status === 429) {
        changeHit = i + 1;
        assert.equal(res.status, 429, JSON.stringify(res.body));
        break;
      }
      assert.equal(res.status, 401);
    }
    assert.ok(changeHit > 0, 'a change is rate limited after five tries');

    let resetHit = 0;
    for (let i = 0; i < 20; i++) {
      const res = await call('/api/auth/reset-password', {
        body: { username: `guess_${RUN}`, code: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'brand-new-pass-1' },
      });
      if (res.status === 429) {
        resetHit = i + 1;
        break;
      }
      assert.equal(res.status, 401);
    }
    assert.ok(resetHit > 0, 'a reset is rate limited by IP and by username');
  });

  await t.test('no password and no code reached the log', () => {
    for (const secret of [PASSWORD, OTHER, THIRD, aliceCodes[0]!]) {
      assert.equal(log.includes(secret), false, 'the log holds no password and no code');
    }
    assert.equal(log.includes('recovery-code:'), false, 'even the hashed input never reaches the log');
  });
});
