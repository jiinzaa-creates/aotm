#!/usr/bin/env node
/**
 * Creates a consistent online snapshot of the SQLite database and verifies the
 * copy before keeping it. `VACUUM INTO` is safe while the server is running and
 * produces a single self-contained file, unlike copying the live WAL database.
 *
 *   node scripts/backup.mjs [outputDir]
 *
 * Environment:
 *   MULTIVERSE_BACKUP_DIR  destination directory (default ./backups)
 *   BACKUP_KEEP            how many snapshots to retain (default 10)
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from '../server/config.ts';

const outDir = resolve(process.argv[2] ?? process.env.MULTIVERSE_BACKUP_DIR ?? join(process.cwd(), 'backups'));
const keep = Math.max(1, Number(process.env.BACKUP_KEEP ?? 10));

if (config.databaseUrl) {
  console.error(
    'DATABASE_URL is set, so this process uses Postgres. scripts/backup.mjs only snapshots SQLite; ' +
      'use your provider snapshot or pg_dump/pg_basebackup for Postgres.',
  );
  process.exit(1);
}

if (!existsSync(config.dbPath)) {
  console.error(`No database at ${config.dbPath}; nothing to back up.`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = join(outDir, `multiverse-${stamp}.db`);

const db = new DatabaseSync(config.dbPath);
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
db.close();

const check = new DatabaseSync(target);
const integrity = check.prepare('PRAGMA integrity_check').get();
const users = check.prepare('SELECT COUNT(*) AS n FROM users').get();
const characters = check.prepare('SELECT COUNT(*) AS n FROM characters').get();
check.close();

if (integrity?.integrity_check !== 'ok') {
  rmSync(target, { force: true });
  console.error(`Backup failed its integrity check: ${JSON.stringify(integrity)}`);
  process.exit(1);
}

// Freshness for monitoring and the status page. The snapshot is the artifact;
// this row only says when a verified backup last completed.
const live = new DatabaseSync(config.dbPath);
const record = live.prepare(
  'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
);
record.run('last_backup_at', String(Date.now()));
record.run('last_backup_file', target);
record.run('last_backup_bytes', String(statSync(target).size));
live.close();

const snapshots = readdirSync(outDir)
  .filter((file) => /^multiverse-.*\.db$/.test(file))
  .map((file) => ({ file, at: statSync(join(outDir, file)).mtimeMs }))
  .sort((a, b) => b.at - a.at);

for (const stale of snapshots.slice(keep)) rmSync(join(outDir, stale.file), { force: true });

console.log(
  JSON.stringify(
    {
      backup: target,
      bytes: statSync(target).size,
      integrity: integrity.integrity_check,
      users: users.n,
      characters: characters.n,
      retained: Math.min(snapshots.length, keep),
    },
    null,
    2,
  ),
);
