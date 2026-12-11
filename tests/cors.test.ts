/**
 * A client hosted on another site (GitHub Pages) has to reach the API and the
 * socket with the session cookie attached. These tests boot a real server twice:
 *
 *   1. configured for a cross-site client (`CROSS_SITE_ORIGINS` +
 *      `SESSION_COOKIE_SAMESITE=none`) — the Pages shape;
 *   2. with the defaults — the container shape, which must not change.
 *
 * What is proven: an allowed origin gets an exact CORS answer and a cookie the
 * browser will send; a stranger's origin gets nothing; when the cookie has to be
 * `SameSite=None`, a write without an `Origin` is refused, because the browser's
 * own protection is gone and the allow-list is the replacement.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLIENT = 'https://client.example';
const STRANGER = 'https://stranger.example';

const workDir = mkdtempSync(join(tmpdir(), 'aotm-cors-'));

interface Running {
  process: ChildProcess;
  base: string;
  stop: () => Promise<void>;
}

async function boot(port: number, env: Record<string, string>): Promise<Running> {
  const child = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      MULTIVERSE_DB: join(workDir, `cors-${port}.db`),
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 120));
  }
  return {
    process: child,
    base,
    stop: () =>
      new Promise<void>((done) => {
        if (child.exitCode !== null) return done();
        child.once('exit', () => done());
        child.kill('SIGTERM');
      }),
  };
}

async function register(base: string, username: string, origin?: string): Promise<string> {
  const res = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ username, password: 'correct_horse_battery_staple_9', ageConfirmed: true }),
  });
  const cookie = res.headers.get('set-cookie');
  assert.equal(res.status, 200, await res.text());
  assert.ok(cookie, 'registration sets a session cookie');
  return cookie!;
}

test('a cross-site client gets credentials on the API and the socket', async (t) => {
  const server = await boot(8821, {
    CROSS_SITE_ORIGINS: CLIENT,
    SESSION_COOKIE_SAMESITE: 'none',
  });
  t.after(() => server.stop());

  await t.test('preflight names the origin, not a wildcard', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'OPTIONS',
      headers: { Origin: CLIENT, 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), CLIENT);
    assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
    assert.match(res.headers.get('access-control-allow-methods') ?? '', /POST/);
    assert.match(res.headers.get('vary') ?? '', /Origin/);
  });

  await t.test('a stranger gets no CORS answer and no preflight', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'OPTIONS',
      headers: { Origin: STRANGER },
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  await t.test('login from the allowed origin sets a Secure, SameSite=None cookie', async () => {
    const cookie = await register(server.base, 'pages_player', CLIENT);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=None/);
    assert.match(cookie, /Secure/);
  });

  await t.test('a write from the allowed origin carries the session', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: CLIENT },
      body: JSON.stringify({
        username: 'pages_player_two',
        password: 'correct_horse_battery_staple_9',
        ageConfirmed: true,
      }),
    });
    assert.equal(res.status, 200, await res.text());
    assert.equal(res.headers.get('access-control-allow-origin'), CLIENT);
    assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
  });

  await t.test('a write from a stranger is refused', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: STRANGER },
      body: JSON.stringify({ username: 'stranger_player', password: 'correct_horse_battery_staple_9' }),
    });
    assert.equal(res.status, 403);
  });

  await t.test('a write with no Origin is refused once SameSite is gone', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'no_origin_player', password: 'correct_horse_battery_staple_9' }),
    });
    assert.equal(res.status, 403, 'the origin allow-list replaces the SameSite guard');
  });

  await t.test('the socket accepts the allowed origin and refuses a stranger', async () => {
    const cookie = await register(server.base, 'socket_player', CLIENT);
    const wsUrl = server.base.replace('http', 'ws') + '/ws';

    const refused = await new Promise<number>((done) => {
      const socket = new WebSocket(wsUrl, { origin: STRANGER, headers: { Cookie: cookie.split(';')[0]! } });
      socket.on('unexpected-response', (_req, res) => {
        done(res.statusCode ?? 0);
        socket.terminate();
      });
      socket.on('open', () => {
        done(0);
        socket.close();
      });
      socket.on('error', () => done(-1));
    });
    assert.equal(refused, 403, 'a stranger cannot open a socket with the player cookie');

    const accepted = await new Promise<number>((done) => {
      const socket = new WebSocket(wsUrl, { origin: CLIENT, headers: { Cookie: cookie.split(';')[0]! } });
      socket.on('open', () => {
        done(101);
        socket.close();
      });
      socket.on('unexpected-response', (_req, res) => {
        done(res.statusCode ?? 0);
        socket.terminate();
      });
      socket.on('error', () => done(-1));
    });
    assert.equal(accepted, 101, 'the listed origin reaches the hub');
  });
});

test('the default deployment keeps SameSite=Lax and its own protection', async (t) => {
  const server = await boot(8822, {});
  t.after(() => server.stop());

  await t.test('the session cookie stays Lax and needs no Secure off production', async () => {
    const cookie = await register(server.base, 'home_player');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.doesNotMatch(cookie, /Secure/);
  });

  await t.test('a preflight from anywhere is refused, because no origin is listed', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'OPTIONS',
      headers: { Origin: CLIENT },
    });
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  await t.test('a write from another site is refused, as before', async () => {
    const res = await fetch(`${server.base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: STRANGER },
      body: JSON.stringify({ username: 'stray', password: 'correct_horse_battery_staple_9' }),
    });
    assert.equal(res.status, 403);
  });

  await t.test('a client that sends no Origin still works, as before', async () => {
    const cookie = await register(server.base, 'quiet_client');
    assert.ok(cookie.includes('mv_session='));
  });
});

test.after(() => rmSync(workDir, { recursive: true, force: true }));
