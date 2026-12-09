#!/usr/bin/env node
/**
 * Restores a SQLite snapshot made by `scripts/backup.mjs`.
 *
 *   npm run restore -- backups/multiverse-2026-12-07T03-45-09-432Z.db
 *   npm run restore -- <snapshot> --force     # required when NODE_ENV=production
 *
 * The snapshot is verified before the live file is touched: integrity, the
 * migration ledger and the row counts must all be readable. The current database
 * is copied to `<path>.pre-restore-<stamp>` first, stale WAL files are removed,
 * and the restored file is checked again. Postgres restores belong to the
 * provider (snapshot/PITR) or to `pg_restore`; this script refuses that case
 * instead of overwriting the wrong store.
 */
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from '../server/config.ts';

const snapshotArg = process.argv[2];
const force = process.argv.includes('--force');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function inspect(path) {
  const db = new DatabaseSync(path);
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const ledger = db
      .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .get();
    const users = db.prepare('SELECT COUNT(*) AS n FROM users').get();
    const characters = db.prepare('SELECT COUNT(*) AS n FROM characters').get();
    return {
      integrity: String(integrity?.integrity_check ?? 'unknown'),
      hasLedger: Number(ledger?.n ?? 0) === 1,
      users: Number(users?.n ?? 0),
      characters: Number(characters?.n ?? 0),
    };
  } finally {
    db.close();
  }
}

if (config.databaseUrl) {
  fail(
    'DATABASE_URL is set, so this process uses Postgres. scripts/restore.mjs only restores SQLite files; ' +
      'use the provider snapshot/PITR or pg_restore for Postgres.',
  );
}

if (!snapshotArg) fail('Usage: npm run restore -- <snapshot.db> [--force]');

const snapshot = resolve(snapshotArg);
if (!existsSync(snapshot)) fail(`No snapshot at ${snapshot}.`);

const before = inspect(snapshot);
if (before.integrity !== 'ok') fail(`Snapshot failed its integrity check: ${before.integrity}`);
if (!before.hasLedger) fail('Snapshot has no schema_migrations table; it is not a migrated game database.');

if (config.isProduction && !force) {
  fail('NODE_ENV=production refuses to overwrite the live database without --force.');
}

const target = config.dbPath;
let safety = null;
if (existsSync(target)) {
  safety = `${target}.pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  copyFileSync(target, safety);
}
for (const suffix of ['-wal', '-shm']) rmSync(`${target}${suffix}`, { force: true });
copyFileSync(snapshot, target);

const after = inspect(target);
if (after.integrity !== 'ok') fail(`Restored database failed its integrity check: ${after.integrity}`);

console.log(
  JSON.stringify(
    {
      restored: target,
      snapshot,
      bytes: statSync(target).size,
      safetyCopy: safety,
      integrity: after.integrity,
      users: after.users,
      characters: after.characters,
      snapshotUsers: before.users,
      snapshotCharacters: before.characters,
    },
    null,
    2,
  ),
);
