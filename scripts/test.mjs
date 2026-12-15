#!/usr/bin/env node
/**
 * Runs the test suites with an isolated database.
 *
 * Some unit suites import game modules that touch the persistence layer on
 * import. Without this wrapper they would open (and migrate) the developer's
 * real `data/multiverse.db`. Here they get a throwaway file that is removed
 * afterwards, and every suite still runs in the same process tree so exit codes
 * propagate unchanged. Test files run one at a time: they share this database,
 * and concurrent world-boss and faction-war writes made the suite flaky.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Usage: node scripts/test.mjs <test-file...>');
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), 'aotm-tests-'));
const env = {
  ...process.env,
  NODE_ENV: 'test',
  MULTIVERSE_DB: join(dir, 'suite.db'),
  // The full suite registers many accounts from one IP; the auth limiter is not
  // what these tests measure, and account-security.test.ts sets its own limits.
  RATE_LIMIT_AUTH: '10000',
  RATE_LIMIT_IP: '100000',
  RATE_LIMIT_USER: '100000',
};
// A developer shell may have DATABASE_URL set for a real database. The SQLite
// suites must never inherit it; the Postgres suite supplies its own URLs to the
// child server it starts.
delete env.DATABASE_URL;
delete env.DATABASE_REPLICA_URL;
const child = spawn(process.execPath, ['--no-warnings', '--test', '--test-concurrency=1', ...files], {
  cwd: root,
  stdio: 'inherit',
  env,
});

const cleanup = () => rmSync(dir, { recursive: true, force: true });

child.on('exit', (code, signal) => {
  cleanup();
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
child.on('error', (error) => {
  cleanup();
  console.error(error.message);
  process.exit(1);
});
