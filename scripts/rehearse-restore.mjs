#!/usr/bin/env node
/**
 * Rehearses the SQLite backup and restore round trip against a fresh synthetic
 * database in the system temp directory. It never touches a real database and
 * refuses to run when DATABASE_URL is set.
 *
 *   npm run rehearse:restore
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '../server/migrate.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL is set; this rehearsal only runs against a synthetic SQLite database.');
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'aotm-rehearse-'));
const dbPath = join(work, 'live.db');
const backupDir = join(work, 'backups');

function runScript(name, args = {}, extraEnv = {}) {
  return spawnSync(process.execPath, ['--no-warnings', `scripts/${name}`, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MULTIVERSE_DB: dbPath,
      MULTIVERSE_BACKUP_DIR: backupDir,
      BACKUP_KEEP: '3',
      LOG_LEVEL: 'error',
      ...extraEnv,
    },
  });
}

// Seed a synthetic database with one account row.
const seedDb = new DatabaseSync(dbPath);
applyMigrations(seedDb, { baselineIfPopulated: true });
seedDb
  .prepare('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)')
  .run('u1', 'Tester', 'tester', 'hash', 1);
seedDb.close();

const backup = runScript('backup.mjs', []);
if (backup.status !== 0) {
  console.error(backup.stderr || backup.stdout);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}
const backupInfo = JSON.parse(backup.stdout);

// Delete the row so the restore has to bring it back.
const live = new DatabaseSync(dbPath);
live.prepare("DELETE FROM users WHERE id = 'u1'").run();
live.close();

const snapshots = readdirSync(backupDir).filter((file) => /^multiverse-.*\.db$/.test(file));
const newest = snapshots.sort().at(-1);
const restore = runScript('restore.mjs', [join(backupDir, newest)]);
if (restore.status !== 0) {
  console.error(restore.stderr || restore.stdout);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}
const restoreInfo = JSON.parse(restore.stdout);

const check = new DatabaseSync(dbPath);
const users = Number(check.prepare('SELECT COUNT(*) AS n FROM users').get().n);
const integrity = String(check.prepare('PRAGMA integrity_check').get().integrity_check);
check.close();

if (integrity !== 'ok' || users !== 1) {
  console.error(`rehearsal failed: integrity=${integrity}, users=${users}`);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      workDir: work,
      backup: backupInfo.backup,
      restoredUsers: users,
      safetyCopy: restoreInfo.safetyCopy,
    },
    null,
    2,
  ),
);
// Leave the temp directory in place for inspection; the OS cleans tmpdir.