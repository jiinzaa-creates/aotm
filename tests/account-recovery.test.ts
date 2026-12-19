/**
 * Account recovery and lockout fairness.
 *
 * The promises under test:
 *   * a stranger's failed sign-ins or recovery-code guesses on another IP cannot
 *     use up the owner's attempts and lock the real account out;
 *   * the stated rate-limit wait is real, the bucket starts again at that time,
 *     and a correct credential works once the wait ends;
 *   * an unknown username and a wrong password get the same refusal, and login
 *     runs the password hash for an unknown name too;
 *   * a kept-active session renews its browser cookie with its server expiry;
 *   * an ended session says how to sign in again.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { rateLimit } from '../server/http.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8835;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-recovery-'));
const DB_PATH = join(workDir, 'test.db');
const PASSWORD = 'multiverse-123';
const NEW_PASSWORD = 'multiverse-456';
const OWNER_IP = '198.51.100.20';
const ATTACKER_IP = '198.51.100.30';
const OTHER_IP = '198.51.100.40';
const AUTH_LIMIT = 3;
const FOURTEEN_DAYS_SECONDS = 14 * 24 * 3600;
const SESSION_ENDED = 'Your session has ended. Reload the page to sign in again.';
const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').padEnd(5, 'x').slice(0, 5);

let server: ChildProcess | null = null;
let log = '';

interface Reply {
  status: number;
  body: any;
  setCookie: string[];
  retryAfter: string | null;
}

function source(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

async function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      MULTIVERSE_DB: DB_PATH,
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      RATE_LIMIT_AUTH: String(AUTH_LIMIT),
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
  options: { body?: unknown; cookie?: string; ip?: string } = {},
): Promise<Reply> {
  const res = await fetch(BASE + path, {
    method: options.body === undefined ? 'GET' : 'POST',
    headers: {
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.ip ? { 'X-Forwarded-For': options.ip } : {}),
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
  return {
    status: res.status,
    body,
    setCookie: res.headers.getSetCookie?.() ?? [],
    retryAfter: res.headers.get('retry-after'),
  };
}

function expiryOfSession(username: string): number {
  const handle = new DatabaseSync(DB_PATH);
  try {
    const row = handle
      .prepare(
        'SELECT s.expires_at AS expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.username_lower = ? ORDER BY s.expires_at DESC LIMIT 1',
      )
      .get(username.toLowerCase()) as { expires: number } | undefined;
    assert.ok(row, 'the session row exists');
    return row.expires;
  } finally {
    handle.close();
  }
}

function ageSession(username: string, expiresAt: number): void {
  const handle = new DatabaseSync(DB_PATH);
  try {
    handle
      .prepare(
        'UPDATE sessions SET expires_at = ? WHERE user_id = (SELECT id FROM users WHERE username_lower = ?)',
      )
      .run(expiresAt, username.toLowerCase());
  } finally {
    handle.close();
  }
}

test('a rate-limit wait is real and a fresh bucket starts at the stated time', () => {
  const realNow = Date.now;
  let clock = 2_000_000_000_000;
  Date.now = () => clock;
  const key = `recovery-boundary-${process.pid}`;
  try {
    rateLimit(key, 2, 1000);
    rateLimit(key, 2, 1000);
    assert.throws(
      () => rateLimit(key, 2, 1000),
      (error: { status?: number; code?: string; retryAfterSec?: number; message?: string }) =>
        error.status === 429 &&
        error.code === 'rate_limited' &&
        error.retryAfterSec === 1 &&
        /Try again in 1s\./.test(error.message ?? ''),
      'the refusal states the real remaining wait',
    );

    clock += 999;
    assert.throws(
      () => rateLimit(key, 2, 1000),
      (error: { retryAfterSec?: number }) => error.retryAfterSec === 1,
      'one millisecond before reset the wait is still one second',
    );

    clock += 1;
    assert.doesNotThrow(() => rateLimit(key, 2, 1000), 'the limit clears at the stated time');
    assert.doesNotThrow(() => rateLimit(key, 2, 1000), 'the fresh window allows its full count');
    assert.throws(
      () => rateLimit(key, 2, 1000),
      (error: { retryAfterSec?: number }) => error.retryAfterSec === 1,
      'the fresh window then enforces its own limit',
    );
  } finally {
    Date.now = realNow;
  }
});

test('login and recovery are hashed alike, and cookie/session expiry stay one lifetime', () => {
  const auth = source('server/auth.ts');
  assert.ok(
    auth.includes('verifyPassword(password, user ? user.pass_hash : DUMMY_PASSWORD_HASH)'),
    'an unknown username still runs the password hash',
  );
  const routes = source('server/routes.ts');
  assert.match(routes, /const passwordOk = loginPasswordMatches\(user, body\.password\);/);
  assert.match(routes, /if \(!user \|\| !passwordOk\)/);
  assert.ok(routes.includes('`auth:user:${body.username.trim().toLowerCase()}:${ctx.ip}`'));
  assert.ok(routes.includes('`reset:user:${name}:${ctx.ip}`'));
  assert.ok(routes.includes('ctx.cookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS)'));
});

test('lockout fairness and owner recovery from another connection', { timeout: 120_000 }, async (t) => {
  await startServer();
  t.after(async () => {
    await stopServer();
    rmSync(workDir, { recursive: true, force: true });
  });

  const username = `recover_${RUN}`;
  const reg = await call('/api/auth/register', {
    body: { username, password: PASSWORD, ageConfirmed: true },
    ip: OWNER_IP,
  });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const ownerCookie = reg.setCookie.find((entry) => entry.startsWith('mv_session='))!.split(';')[0]!;
  assert.ok(
    reg.setCookie.some((entry) => entry.startsWith('mv_session=') && entry.includes(`Max-Age=${FOURTEEN_DAYS_SECONDS}`)),
    'the cookie lifetime matches the configured session lifetime',
  );

  const taken = await call('/api/auth/register', {
    body: { username, password: PASSWORD, ageConfirmed: true },
    ip: OTHER_IP,
  });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.error.code, 'username_taken');
  assert.equal(taken.body.error.message, 'That username cannot be used. Sign in if it is yours, or choose another.');

  const unknown = await call('/api/auth/login', {
    body: { username: `nobody_${RUN}`, password: PASSWORD },
    ip: OTHER_IP,
  });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error.code, 'bad_credentials');
  assert.equal(unknown.body.error.message, 'Wrong username or password.');

  let wrongMessage = '';
  for (let attempt = 0; attempt < AUTH_LIMIT; attempt += 1) {
    const wrong = await call('/api/auth/login', {
      body: { username, password: 'not-the-password' },
      ip: ATTACKER_IP,
    });
    assert.equal(wrong.status, 401, JSON.stringify(wrong.body));
    assert.equal(wrong.body.error.code, 'bad_credentials');
    wrongMessage = wrong.body.error.message;
  }
  assert.equal(wrongMessage, unknown.body.error.message, 'unknown name and wrong password read the same');

  const limited = await call('/api/auth/login', {
    body: { username, password: 'not-the-password' },
    ip: ATTACKER_IP,
  });
  assert.equal(limited.status, 429, JSON.stringify(limited.body));
  assert.equal(limited.body.error.code, 'rate_limited');
  assert.match(limited.retryAfter ?? '', /^\d+$/);
  const stated = /Try again in (\d+)s\./.exec(limited.body.error.message);
  assert.ok(stated, 'the refusal states a wait');
  assert.equal(Number(stated[1]), Number(limited.retryAfter), 'Retry-After and the message agree');
  assert.ok(Number(limited.retryAfter) > 0, 'the stated wait is positive');

  const ownerLogin = await call('/api/auth/login', {
    body: { username, password: PASSWORD },
    ip: OWNER_IP,
  });
  assert.equal(ownerLogin.status, 200, 'the owner signs in from their own connection despite the attack');
  assert.ok(ownerLogin.setCookie.some((entry) => entry.startsWith('mv_session=')));
  const signedInCookie = ownerLogin.setCookie.find((entry) => entry.startsWith('mv_session='))!.split(';')[0]!;

  const ended = await call('/api/me', { ip: OTHER_IP });
  assert.equal(ended.status, 401);
  assert.equal(ended.body.error.code, 'unauthenticated');
  assert.equal(ended.body.error.message, SESSION_ENDED);

  // A kept-active session slides both its database expiry and its browser cookie.
  const nearExpiry = Date.now() + 60_000;
  ageSession(username, nearExpiry);
  const slide = await call('/api/me', { cookie: signedInCookie, ip: OWNER_IP });
  assert.equal(slide.status, 200, JSON.stringify(slide.body));
  assert.ok(
    slide.setCookie.some((entry) => entry.startsWith('mv_session=') && entry.includes(`Max-Age=${FOURTEEN_DAYS_SECONDS}`)),
    'the renewed session sends a fresh cookie with the full lifetime',
  );
  assert.ok(expiryOfSession(username) > nearExpiry, 'the server expiry moved forward too');

  const made = await call('/api/auth/recovery-codes', {
    cookie: signedInCookie,
    body: { currentPassword: PASSWORD },
    ip: OWNER_IP,
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const codes = made.body.codes as string[];
  assert.equal(codes.length, 8);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const guess = await call('/api/auth/reset-password', {
      body: { username, code: 'AAAA-BBBB-CCCC-DDDD', newPassword: NEW_PASSWORD },
      ip: ATTACKER_IP,
    });
    assert.equal(guess.status, 401, JSON.stringify(guess.body));
    assert.equal(guess.body.error.code, 'reset_refused');
  }

  const recovered = await call('/api/auth/reset-password', {
    body: { username, code: codes[0], newPassword: NEW_PASSWORD },
    ip: OWNER_IP,
  });
  assert.equal(recovered.status, 200, 'the owner recovers with a real code from their own connection');
  assert.equal(recovered.setCookie.length, 0, 'a reset sets no cookie');

  const again = await call('/api/auth/login', {
    body: { username, password: NEW_PASSWORD },
    ip: OWNER_IP,
  });
  assert.equal(again.status, 200, 'the new password signs in after the attacker stops');
  assert.ok(again.setCookie.some((entry) => entry.startsWith('mv_session=')));

  assert.equal(ownerCookie.startsWith('mv_session='), true);
  assert.equal(log.includes(PASSWORD), false, 'no password reaches the log');
  assert.equal(log.includes(NEW_PASSWORD), false);
  for (const code of codes) assert.equal(log.includes(code), false, 'no recovery code reaches the log');
});
