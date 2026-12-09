/**
 * Backups and restores, run as the real scripts against temp files.
 *
 * `scripts/backup.mjs` is spawned with its own MULTIVERSE_DB, so the suite
 * database is untouched. The round trip proves three things: a verified snapshot
 * is made and recorded, a restore brings a deleted row back after keeping a
 * safety copy, and a corrupt snapshot is refused without touching the live file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations } from '../server/migrate.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'aotm-backup-'));
const dbPath = join(work, 'live.db');
const backupDir = join(work, 'backups');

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

function counts(): { users: number; backupAt: number | null } {
  const db = new DatabaseSync(dbPath);
  try {
    const users = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
    const at = db.prepare("SELECT value FROM meta WHERE key = 'last_backup_at'").get() as { value: string } | undefined;
    return { users: Number(users.n), backupAt: at ? Number(at.value) : null };
  } finally {
    db.close();
  }
}

function script(name: string, args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--no-warnings', `scripts/${name}`, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MULTIVERSE_DB: dbPath,
      MULTIVERSE_BACKUP_DIR: backupDir,
      BACKUP_KEEP: '2',
      LOG_LEVEL: 'error',
      ...env,
    },
  });
}

function snapshots(): string[] {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir).filter((file) => /^multiverse-.*\.db$/.test(file));
}

/** ISO timestamps sort lexically, so the last name is the newest snapshot. */
function newestSnapshot(): string {
  const file = snapshots().sort().at(-1);
  assert.ok(file, 'a snapshot exists');
  return join(backupDir, file);
}

test.after(() => rmSync(work, { recursive: true, force: true }));

test('backups and restores round-trip on real files', async (t) => {
  seed();

  await t.test('a backup is verified and its freshness is recorded', () => {
    const result = script('backup.mjs', []);
    assert.equal(result.status, 0, result.stderr);
    const info = JSON.parse(result.stdout) as { backup: string; integrity: string; users: number; retained: number };
    assert.equal(info.integrity, 'ok');
    assert.equal(info.users, 1);
    assert.equal(info.retained, 1);
    assert.ok(existsSync(info.backup));
    assert.ok((counts().backupAt ?? 0) > 0, 'meta records when the backup finished');
  });

  await t.test('retention keeps the newest two snapshots', () => {
    assert.equal(script('backup.mjs', []).status, 0);
    assert.equal(script('backup.mjs', []).status, 0);
    assert.equal(snapshots().length, 2);
  });

  await t.test('a restore brings a deleted row back and keeps a safety copy', () => {
    const db = new DatabaseSync(dbPath);
    db.prepare("DELETE FROM users WHERE id = 'u1'").run();
    db.close();
    assert.equal(counts().users, 0);

    // Retention kept the two newest snapshots; either contains the deleted row.
    const result = script('restore.mjs', [newestSnapshot()]);
    assert.equal(result.status, 0, result.stderr);
    const info = JSON.parse(result.stdout) as { users: number; safetyCopy: string | null; integrity: string };
    assert.equal(info.integrity, 'ok');
    assert.equal(info.users, 1);
    assert.ok(info.safetyCopy && existsSync(info.safetyCopy), 'the previous database was kept');
    assert.equal(counts().users, 1);
  });

  await t.test('a corrupt snapshot is refused and the live database is untouched', () => {
    const bad = join(work, 'corrupt.db');
    writeFileSync(bad, 'this is not a database', 'utf8');
    const result = script('restore.mjs', [bad]);
    assert.notEqual(result.status, 0, 'a corrupt file must not restore');
    assert.equal(counts().users, 1, 'the live database still has its row');
  });

  await t.test('a missing snapshot is refused', () => {
    const result = script('restore.mjs', [join(work, 'nope.db')]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /No snapshot/);
  });

  await t.test('a Postgres configuration refuses both scripts', () => {
    const url = 'postgres://user:pass@127.0.0.1:5432/game';
    const backup = script('backup.mjs', [], { DATABASE_URL: url });
    const restore = script('restore.mjs', [newestSnapshot()], { DATABASE_URL: url });
    assert.notEqual(backup.status, 0);
    assert.match(backup.stderr, /only snapshots SQLite/);
    assert.notEqual(restore.status, 0);
    assert.match(restore.stderr, /only restores SQLite/);
  });
});
