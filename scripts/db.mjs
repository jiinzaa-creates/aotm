#!/usr/bin/env node
/**
 * Database CLI: migrations, status and (development only) reset.
 *
 *   node scripts/db.mjs status
 *   node scripts/db.mjs migrate
 *   node scripts/db.mjs rollback
 *   node scripts/db.mjs reset      # destructive; refuses in production
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, rmSync } from 'node:fs';
import { config } from '../server/config.ts';
import { applyMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';

const command = process.argv[2] ?? 'status';
const dbPath = config.dbPath;

function open() {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

function migrate(db) {
  const result = applyMigrations(db, { baselineIfPopulated: true });
  if (result.adopted.length) console.log(`adopted existing schema as ${result.adopted.join(', ')}`);
  console.log(result.applied.length ? `applied: ${result.applied.join(', ')}` : 'no pending migrations');
}

if (command === 'reset') {
  if (config.isProduction && !process.argv.includes('--force')) {
    console.error('Refusing to reset a production database. Stop the server and pass --force only if you mean it.');
    process.exit(1);
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    if (existsSync(file)) rmSync(file);
  }
  console.log(`removed ${dbPath}`);
  const db = open();
  migrate(db);
  db.close();
  process.exit(0);
}

const db = open();

if (command === 'status') {
  const status = migrationStatus(db);
  console.log(
    JSON.stringify(
      {
        database: dbPath,
        current: status.current,
        applied: status.applied.map((row) => ({ version: row.version, name: row.name, at: row.applied_at })),
        pending: status.pending,
        upToDate: status.upToDate,
      },
      null,
      2,
    ),
  );
} else if (command === 'migrate') {
  migrate(db);
} else if (command === 'rollback') {
  const version = rollbackMigration(db);
  console.log(version ? `rolled back ${version}` : 'nothing to roll back');
} else {
  console.error(`Unknown command "${command}". Use: status | migrate | rollback | reset`);
  process.exitCode = 1;
}

db.close();
