import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '../server/migrate.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'aotm-integrity-'));
const dbPath = join(work, 'live.db');

function seed(): void {
  const db = new DatabaseSync(dbPath);
  applyMigrations(db, { baselineIfPopulated: true });
  db.prepare('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
    'u1',
    'Tester',
    'tester',
    'hash',
    1,
  );
  db.close();
}

function run(env: Record<string, string> = {}): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, ['--no-warnings', 'scripts/integrity-check.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test', MULTIVERSE_DB: dbPath, LOG_LEVEL: 'error', ...env },
  });
}

test.after(() => rmSync(work, { recursive: true, force: true }));

test('a clean synthetic database passes the integrity check', () => {
  seed();
  const result = run();
  assert.equal(result.status, 0, result.stderr as string);
  const info = JSON.parse(result.stdout as string) as { ok: boolean; checks: Record<string, { ok: boolean }> };
  assert.equal(info.ok, true);
  assert.equal(info.checks.integrity.ok, true);
  assert.equal(info.checks.foreign_keys.ok, true);
  assert.equal(info.checks.migrations.ok, true);
});

test('a missing migration row fails the check', () => {
  const db = new DatabaseSync(dbPath);
  db.prepare("DELETE FROM schema_migrations WHERE version = '0053'").run();
  db.close();
  const result = run();
  assert.notEqual(result.status, 0);
  const info = JSON.parse(result.stdout as string) as { ok: boolean; checks: { migrations: { ok: boolean } } };
  assert.equal(info.ok, false);
  assert.equal(info.checks.migrations.ok, false);
});

test('a foreign-key violation fails the check', () => {
  // Re-seed a clean database first.
  rmSync(dbPath, { force: true });
  seed();
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = OFF');
  db.prepare(
    "INSERT INTO account_notes_seen (user_id, seen_entry_id, updated_at) VALUES (?, ?, ?)",
  ).run('no-such-user', 'x', 1);
  db.close();
  const result = run();
  assert.notEqual(result.status, 0);
  const info = JSON.parse(result.stdout as string) as { ok: boolean; checks: { foreign_keys: { ok: boolean } } };
  assert.equal(info.ok, false);
  assert.equal(info.checks.foreign_keys.ok, false);
});

test('a missing database file fails the check', () => {
  const missing = join(work, 'nope.db');
  const result = spawnSync(process.execPath, ['--no-warnings', 'scripts/integrity-check.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test', MULTIVERSE_DB: missing, LOG_LEVEL: 'error' },
  });
  assert.notEqual(result.status, 0);
  const info = JSON.parse(result.stdout as string) as { ok: boolean };
  assert.equal(info.ok, false);
});