#!/usr/bin/env node
/**
 * Read-only integrity check for the game database.
 *
 *   node scripts/integrity-check.mjs
 *
 * It never writes. It checks storage integrity, foreign keys, the migration
 * ledger and basic row counts, then prints one JSON object and exits 0 only
 * when every check passes.
 *
 * Environment:
 *   MULTIVERSE_DB   SQLite file (used when DATABASE_URL is unset)
 *   DATABASE_URL    Postgres primary
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { config } from '../server/config.ts';

async function sqliteCheck() {
  const checks = {};
  let ok = true;
  const fail = (name, detail) => {
    checks[name] = { ok: false, detail };
    ok = false;
  };
  const pass = (name, detail) => {
    checks[name] = { ok: true, detail };
  };

  if (!existsSync(config.dbPath)) {
    fail('database', `no file at ${config.dbPath}`);
    return { ok: false, engine: 'sqlite', checks };
  }

  const db = new DatabaseSync(config.dbPath);
  try {
    db.exec('PRAGMA query_only = ON');
    const integrity = db.prepare('PRAGMA integrity_check').get();
    if (integrity?.integrity_check !== 'ok') {
      fail('integrity', String(integrity?.integrity_check ?? 'unknown'));
    } else {
      pass('integrity', 'ok');
    }

    const fkRows = db.prepare('PRAGMA foreign_key_check').all();
    if (fkRows.length > 0) {
      fail('foreign_keys', `${fkRows.length} violation(s)`);
    } else {
      pass('foreign_keys', 'none');
    }

    const { migrationStatus } = await import('../server/migrate.ts');
    const status = migrationStatus(db);
    if (!status.upToDate) {
      fail(
        'migrations',
        status.pending.length > 0
          ? `${status.pending.length} pending`
          : 'migration ledger mismatch',
      );
    } else {
      pass('migrations', `up to date (${status.current ?? 'none'})`);
    }

    const counts = {};
    for (const table of ['users', 'characters', 'inventory', 'guilds', 'mail', 'audit_log']) {
      try {
        const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
        counts[table] = Number(row?.n ?? 0);
      } catch (error) {
        fail('counts', `${table}: ${error?.message ?? error}`);
      }
    }
    if (checks.counts === undefined) pass('counts', counts);

    const backupAt = db
      .prepare("SELECT value FROM meta WHERE key = 'last_backup_at'")
      .get();
    const raw = Number(backupAt?.value);
    if (!Number.isFinite(raw) || raw <= 0) {
      pass('backup', 'no backup recorded');
    } else {
      const ageMs = Math.max(0, Date.now() - raw);
      const limitMs = config.backupMaxAgeHours * 3_600_000;
      if (ageMs > limitMs) {
        fail('backup', `last backup ${Math.floor(ageMs / 3_600_000)}h ago (limit ${config.backupMaxAgeHours}h)`);
      } else {
        pass('backup', `last backup ${Math.floor(ageMs / 60_000)}m ago`);
      }
    }
  } finally {
    db.close();
  }

  return { ok, engine: 'sqlite', checks };
}

async function postgresCheck() {
  const checks = {};
  let ok = true;
  const fail = (name, detail) => {
    checks[name] = { ok: false, detail };
    ok = false;
  };
  const pass = (name, detail) => {
    checks[name] = { ok: true, detail };
  };

  const { closeDb, dbHealth, dbPath, one, schemaStatus } = await import('../server/db.ts');
  try {
    if (!dbHealth()) {
      fail('database', 'unreachable');
    } else {
      pass('database', 'reachable');
    }

    const status = schemaStatus();
    if (!status.upToDate) {
      fail(
        'migrations',
        status.pending.length > 0
          ? `${status.pending.length} pending`
          : 'migration ledger mismatch',
      );
    } else {
      pass('migrations', `up to date (${status.current ?? 'none'})`);
    }

    const counts = {};
    for (const table of ['users', 'characters', 'inventory', 'guilds', 'mail', 'audit_log']) {
      try {
        const row = one(`SELECT COUNT(*) AS n FROM ${table}`);
        counts[table] = Number(row?.n ?? 0);
      } catch (error) {
        fail('counts', `${table}: ${error?.message ?? error}`);
      }
    }
    if (!checks.counts) pass('counts', counts);

    // This process does not record Postgres backups, and a free-tier provider
    // may have none. Say what is known instead of implying a backup exists.
    pass('backup', 'no backup recorded by this process; provider backups are unverified');
  } finally {
    closeDb();
  }

  return { ok, engine: 'postgres', database: dbPath(), checks };
}

const result = config.databaseUrl ? await postgresCheck() : await sqliteCheck();
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 1;
process.exit(process.exitCode ?? 0);