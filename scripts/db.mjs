#!/usr/bin/env node
/**
 * Database CLI: migrations, status and (development only) reset.
 *
 *   node scripts/db.mjs status
 *   node scripts/db.mjs migrate
 *   node scripts/db.mjs rollback
 *   node scripts/db.mjs reset      # destructive; refuses in production
 *
 * With DATABASE_URL set the same commands operate on Postgres. Reset drops and
 * recreates that database, so it is deliberately guarded.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, rmSync } from 'node:fs';
import { config } from '../server/config.ts';

const command = process.argv[2] ?? 'status';

function sqliteOpen() {
  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

async function postgresReset() {
  if (config.isProduction && !process.argv.includes('--force')) {
    console.error('Refusing to reset a production database. Stop the server and pass --force only if you mean it.');
    process.exit(1);
  }
  const { Client } = await import('pg');
  const url = new URL(config.databaseUrl);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) {
    console.error('DATABASE_URL does not name a database.');
    process.exit(1);
  }
  const adminUrl = new URL(url.toString());
  adminUrl.pathname = '/postgres';
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    const quoted = `"${database.replace(/"/g, '""')}"`;
    await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${quoted}`);
  } finally {
    await client.end();
  }
  console.log(`recreated postgres database ${database}`);
  // Importing the facade applies the baseline to the empty database.
  const { schemaStatus, closeDb } = await import('../server/db.ts');
  const status = schemaStatus();
  console.log(`schema ${status.current ?? 'none'} (${status.pending.length} pending)`);
  closeDb();
}

if (command === 'reset') {
  if (config.databaseUrl) {
    await postgresReset();
    process.exit(0);
  }
  if (config.isProduction && !process.argv.includes('--force')) {
    console.error('Refusing to reset a production database. Stop the server and pass --force only if you mean it.');
    process.exit(1);
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${config.dbPath}${suffix}`;
    if (existsSync(file)) rmSync(file);
  }
  console.log(`removed ${config.dbPath}`);
  const db = sqliteOpen();
  const { applyMigrations } = await import('../server/migrate.ts');
  const result = applyMigrations(db, { baselineIfPopulated: true });
  if (result.adopted.length) console.log(`adopted existing schema as ${result.adopted.join(', ')}`);
  console.log(result.applied.length ? `applied: ${result.applied.join(', ')}` : 'no pending migrations');
  db.close();
  process.exit(0);
}

if (config.databaseUrl) {
  const { closeDb, dbPath, rollbackSchema, schemaStatus } = await import('../server/db.ts');
  if (command === 'status') {
    const status = schemaStatus();
    console.log(
      JSON.stringify(
        {
          database: dbPath(),
          engine: 'postgres',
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
    const status = schemaStatus();
    console.log(status.pending.length ? `applied: ${status.pending.join(', ')}` : 'no pending migrations');
    console.log(`schema ${status.current ?? 'none'} is current`);
  } else if (command === 'rollback') {
    const version = rollbackSchema();
    console.log(version ? `rolled back ${version}` : 'nothing to roll back');
  } else {
    console.error(`Unknown command "${command}". Use: status | migrate | rollback | reset`);
    process.exitCode = 1;
  }
  closeDb();
  process.exit(process.exitCode ?? 0);
}

const { applyMigrations, migrationStatus, rollbackMigration } = await import('../server/migrate.ts');
const db = sqliteOpen();

if (command === 'status') {
  const status = migrationStatus(db);
  console.log(
    JSON.stringify(
      {
        database: config.dbPath,
        engine: 'sqlite',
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
  const result = applyMigrations(db, { baselineIfPopulated: true });
  if (result.adopted.length) console.log(`adopted existing schema as ${result.adopted.join(', ')}`);
  console.log(result.applied.length ? `applied: ${result.applied.join(', ')}` : 'no pending migrations');
} else if (command === 'rollback') {
  const version = rollbackMigration(db);
  console.log(version ? `rolled back ${version}` : 'nothing to roll back');
} else {
  console.error(`Unknown command "${command}". Use: status | migrate | rollback | reset`);
  process.exitCode = 1;
}

db.close();
