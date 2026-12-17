import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8812;
const BASE = `http://127.0.0.1:${PORT}`;
const workDir = mkdtempSync(join(tmpdir(), 'aotm-maintenance-'));
const DB_PATH = join(workDir, 'test.db');

let server: ChildProcess | null = null;
let log = '';

function startServer(): Promise<void> {
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      MULTIVERSE_DB: DB_PATH,
      NODE_ENV: 'test',
      MAINTENANCE_MODE: 'true',
      MAINTENANCE_MESSAGE: 'Closed for a migration.',
      MAINTENANCE_UNTIL: '2026-12-31T00:00:00.000Z',
      RATE_LIMIT_AUTH: '10000',
      RATE_LIMIT_IP: '100000',
      RATE_LIMIT_USER: '100000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (chunk: Buffer) => { log += chunk.toString(); });
  server.stderr!.on('data', (chunk: Buffer) => { log += chunk.toString(); });
  return waitForHealth();
}

async function waitForHealth(timeoutMs = 12_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`server did not become healthy in ${timeoutMs}ms\n${log}`);
}

test.after(async () => {
  if (server) {
    const dying = server;
    server = null;
    await new Promise<void>((done) => {
      dying.once('exit', () => done());
      dying.kill('SIGTERM');
      setTimeout(() => { dying.kill('SIGKILL'); done(); }, 3000).unref();
    });
  }
  rmSync(workDir, { recursive: true, force: true });
});

test('maintenance mode keeps health ready and reports state', async () => {
  await startServer();
  const res = await fetch(`${BASE}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ready, true);
  assert.equal(body.maintenance.enabled, true);
  assert.equal(body.maintenance.message, 'Closed for a migration.');
  assert.equal(typeof body.maintenance.until, 'number');

  const version = await fetch(`${BASE}/api/version`);
  const vbody = await version.json();
  assert.equal(vbody.maintenance.enabled, true);
});

test('maintenance mode refuses mutations with an honest error', async () => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'nobody', password: 'wrong' }),
  });
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.error.code, 'maintenance');
  assert.equal(body.error.details.maintenance.enabled, true);
});
