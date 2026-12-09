#!/usr/bin/env node
/**
 * Deploy rehearsal: run the production path on one machine and prove it.
 *
 *   npm run rehearse
 *
 * It builds the release, writes and verifies the manifest, starts the server in
 * production mode on a throwaway database, runs the smoke suite against it,
 * checks the metrics token, backs the database up and restores it, and confirms
 * the migration set. It does not deploy anything: a public host, TLS and the
 * provider credentials are still the operator's job.
 *
 * Environment:
 *   REHEARSE_PORT  port for the throwaway server (default 8899)
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const PORT = Number(process.env.REHEARSE_PORT ?? 8899);
const BASE = `http://127.0.0.1:${PORT}`;
const METRICS_TOKEN = 'rehearsal-metrics-token-0001';
const INTERNAL_TOKEN = 'rehearsal-internal-token-0001';
const dir = mkdtempSync(join(tmpdir(), 'aotm-rehearsal-'));
const dbPath = join(dir, 'rehearsal.db');
const backupDir = join(dir, 'backups');
const results = [];

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function run(command, args, env = {}) {
  return spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(timeoutMs = 20000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const response = await fetch(`${BASE}/healthz`);
      if (response.ok) return true;
    } catch {
      /* not listening yet */
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  return false;
}

async function get(path, headers = {}) {
  const response = await fetch(`${BASE}${path}`, { headers });
  return { status: response.status, body: await response.text() };
}

let server;
try {
  /* Release: build the client and write the manifest. */
  const release = run('npm', ['run', 'release']);
  record(
    'npm run release writes dist/release.json',
    release.status === 0,
    release.status === 0 ? '' : release.stderr.trim(),
  );
  const manifest = JSON.parse(readFileSync(join(ROOT, 'dist', 'release.json'), 'utf8'));

  /* Production server on a throwaway database. */
  server = spawn(process.execPath, ['--no-warnings', 'server/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      MULTIVERSE_DB: dbPath,
      PORT: String(PORT),
      ALLOWED_ORIGINS: 'localhost',
      METRICS_TOKEN,
      INTERNAL_TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (chunk) => (serverLog += chunk));
  server.stderr.on('data', (chunk) => (serverLog += chunk));

  const healthy = await waitForHealth();
  record('the production server answers /healthz', healthy, healthy ? `${BASE}` : serverLog.slice(-300));
  if (!healthy) throw new Error('the server did not start');

  /* The deploy gate compares the target with the local manifest. */
  const verify = run('npm', ['run', 'release', '--', '--verify', BASE]);
  record(
    'release --verify passes against the running build',
    verify.status === 0,
    verify.status === 0 ? '' : verify.stdout.slice(-300),
  );

  const version = JSON.parse((await get('/api/version')).body);
  record(
    '/api/version reports the manifest commit',
    version.commit === manifest.commit && version.source === 'manifest',
    `${version.source} ${version.commit ?? 'no commit'}`,
  );

  /* Public surfaces. */
  record('/status page answers', (await get('/status')).status === 200);
  const status = JSON.parse((await get('/api/status')).body);
  record(
    '/api/status reports the migrations',
    status.migrations?.current === '0021',
    String(status.migrations?.current),
  );
  record('/api/status is not down', status.status !== 'down', String(status.status));
  record('/metrics refuses an anonymous scrape', (await get('/metrics')).status === 401);
  record(
    '/metrics serves a token scrape',
    (await get('/metrics', { authorization: `Bearer ${METRICS_TOKEN}` })).status === 200,
  );

  /* The end-to-end smoke suite, as a deploy would run it. */
  const smoke = run(process.execPath, ['--no-warnings', 'scripts/smoke.mjs', BASE]);
  const passed = (smoke.stdout.match(/PASS/g) ?? []).length;
  record('scripts/smoke.mjs passes', smoke.status === 0, `${passed} checks`);

  /* A short config gate: a guessable scrape token refuses to boot. */
  const badToken = run(process.execPath, ['--no-warnings', 'server/index.ts'], {
    NODE_ENV: 'production',
    MULTIVERSE_DB: join(dir, 'bad-token.db'),
    PORT: String(PORT + 1),
    ALLOWED_ORIGINS: 'localhost',
    METRICS_TOKEN: 'short',
  });
  record('a short METRICS_TOKEN refuses to boot', badToken.status !== 0);

  /* Stop the server so the CLI tools own the database file. */
  server.kill('SIGTERM');
  await new Promise((done) => setTimeout(done, 500));
  server = null;

  /* Backup, restore and the migration set. */
  const backup = run(process.execPath, ['--no-warnings', 'scripts/backup.mjs', backupDir], { MULTIVERSE_DB: dbPath });
  record('npm run backup writes a snapshot', backup.status === 0, backup.status === 0 ? '' : backup.stderr.trim());
  const snapshot = readdirSync(backupDir)
    .filter((file) => file.endsWith('.db'))
    .sort()
    .at(-1);
  record('the snapshot exists', Boolean(snapshot), snapshot ?? 'none');
  if (snapshot) {
    const restore = run(process.execPath, ['--no-warnings', 'scripts/restore.mjs', join(backupDir, snapshot)], {
      MULTIVERSE_DB: dbPath,
    });
    record(
      'npm run restore restores the snapshot',
      restore.status === 0,
      restore.status === 0 ? '' : restore.stderr.trim(),
    );
  }

  const statusCommand = run(process.execPath, ['--no-warnings', 'scripts/db.mjs', 'status'], { MULTIVERSE_DB: dbPath });
  let migrations = null;
  try {
    const text = statusCommand.stdout;
    migrations = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    /* reported below */
  }
  record(
    'the migration set is current with nothing pending',
    migrations?.current === '0021' && Array.isArray(migrations?.pending) && migrations.pending.length === 0,
    migrations ? `${migrations.current}, ${migrations.pending?.length ?? '?'} pending` : 'no status',
  );
} catch (error) {
  record('the rehearsal ran to the end', false, error instanceof Error ? error.message : String(error));
} finally {
  if (server) server.kill('SIGTERM');
  rmSync(dir, { recursive: true, force: true });
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.error(`Failed: ${failed.map((result) => result.name).join('; ')}`);
  process.exit(1);
}
console.log('Rehearsal passed. A public deploy still needs a host, TLS, a domain and the provider secrets.');
