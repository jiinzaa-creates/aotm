/**
 * Operator CLI integration test for milestone 24.
 *
 * The admin role is intentionally unreachable over HTTP, so its only supported
 * grant path needs its own coverage: a throwaway database, two real accounts,
 * and the actual `scripts/admin.mjs` process for list, idempotent grant,
 * last-admin refusal, revoke and audit rows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations } from '../server/migrate.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const workDir = mkdtempSync(join(tmpdir(), 'aotm-admin-cli-'));
const DB_PATH = join(workDir, 'test.db');

interface AdminRun {
  status: number;
  stdout: string;
  stderr: string;
}

function runAdmin(...args: string[]): AdminRun {
  const result = spawnSync(process.execPath, ['--no-warnings', 'scripts/admin.mjs', ...args], {
    cwd: ROOT,
    env: { ...process.env, MULTIVERSE_DB: DB_PATH, NODE_ENV: 'test' },
    encoding: 'utf8',
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function withDb<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function roleOf(username: string): string | undefined {
  return withDb((db) => {
    const row = db.prepare('SELECT role FROM users WHERE username_lower = ?').get(username.toLowerCase()) as
      { role: string } | undefined;
    return row?.role;
  });
}

function auditCount(event: string): number {
  return withDb((db) => {
    const row = db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE event = ?').get(event) as { n: number };
    return Number(row.n);
  });
}

test.after(() => rmSync(workDir, { recursive: true, force: true }));

test('the admin CLI grants, revokes and protects the last administrator', () => {
  withDb((db) => {
    applyMigrations(db);
    const insert = db.prepare(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    insert.run('u-alpha', 'Alpha', 'alpha', 'scrypt$test', Date.now());
    insert.run('u-beta', 'Beta', 'beta', 'scrypt$test', Date.now());
  });

  const initial = runAdmin('list');
  assert.equal(initial.status, 0, initial.stderr);
  assert.match(initial.stdout, /player\s+Alpha/);
  assert.match(initial.stdout, /player\s+Beta/);

  const grant = runAdmin('grant', 'Alpha');
  assert.equal(grant.status, 0, grant.stderr);
  assert.equal(roleOf('alpha'), 'admin');
  assert.equal(auditCount('admin_role_grant'), 1);

  // Re-running grant is harmless and does not duplicate the audit event.
  const grantAgain = runAdmin('grant', 'alpha');
  assert.equal(grantAgain.status, 0, grantAgain.stderr);
  assert.match(grantAgain.stdout, /already admin/);
  assert.equal(auditCount('admin_role_grant'), 1);

  const afterGrant = runAdmin('list');
  assert.match(afterGrant.stdout, /admin\s+Alpha/);

  // The only administrator cannot be revoked; the refusal must leave the role intact.
  const lastAdmin = runAdmin('revoke', 'alpha');
  assert.equal(lastAdmin.status, 1);
  assert.match(lastAdmin.stderr, /Refusing to revoke the last admin/);
  assert.equal(roleOf('alpha'), 'admin');

  const grantSecond = runAdmin('grant', 'Beta');
  assert.equal(grantSecond.status, 0, grantSecond.stderr);
  assert.equal(roleOf('beta'), 'admin');

  const revoke = runAdmin('revoke', 'Alpha');
  assert.equal(revoke.status, 0, revoke.stderr);
  assert.equal(roleOf('alpha'), 'player');
  assert.equal(auditCount('admin_role_revoke'), 1);

  const final = runAdmin('list');
  assert.match(final.stdout, /player\s+Alpha/);
  assert.match(final.stdout, /admin\s+Beta/);
});
