/**
 * Postgres migration runner. Mirrors `server/migrate.ts` (ordered versions,
 * checksums, adoption and rollback) but uses bigint timestamps and Postgres
 * catalog queries.
 */
import { fileURLToPath } from 'node:url';
import { loadMigrations, type AppliedMigration, type MigrationFile, type MigrationStatus } from './migrate.ts';
import type { PostgresBackend } from './pg.ts';

export const POSTGRES_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/postgres/', import.meta.url));

function migrations(dir: string): MigrationFile[] {
  return loadMigrations(dir);
}

function ensureMigrationsTable(db: PostgresBackend): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at BIGINT NOT NULL
    )
  `);
}

export function appliedPostgresMigrations(db: PostgresBackend): AppliedMigration[] {
  ensureMigrationsTable(db);
  return db.query<AppliedMigration>(
    'SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version',
    [],
  );
}

function tableExists(db: PostgresBackend, name: string): boolean {
  const rows = db.query<{ ok: number }>(
    `SELECT 1 AS ok FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ?`,
    [name],
  );
  return rows.length > 0;
}

export interface PostgresApplyOptions {
  dir?: string;
  baselineIfPopulated?: boolean;
}

export interface PostgresApplyResult {
  applied: string[];
  adopted: string[];
}

export function applyPostgresMigrations(db: PostgresBackend, options: PostgresApplyOptions = {}): PostgresApplyResult {
  const files = migrations(options.dir ?? POSTGRES_MIGRATIONS_DIR);
  ensureMigrationsTable(db);
  const known = new Map(appliedPostgresMigrations(db).map((row) => [row.version, row]));
  const adopted: string[] = [];
  const applied: string[] = [];

  if (known.size === 0 && options.baselineIfPopulated && tableExists(db, 'users')) {
    const baseline = files[0];
    if (baseline) {
      db.run('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)', [
        baseline.version,
        baseline.name,
        baseline.checksum,
        Date.now(),
      ]);
      known.set(baseline.version, {
        version: baseline.version,
        name: baseline.name,
        checksum: baseline.checksum,
        applied_at: Date.now(),
      });
      adopted.push(baseline.version);
    }
  }

  for (const migration of files) {
    const previous = known.get(migration.version);
    if (previous) {
      if (previous.checksum !== migration.checksum) {
        throw new Error(
          `Migration ${migration.version} (${migration.file}) changed after it was applied. ` +
            'Add a new migration instead of editing this one.',
        );
      }
      continue;
    }
    try {
      db.tx(() => {
        db.exec(migration.up);
        db.run('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)', [
          migration.version,
          migration.name,
          migration.checksum,
          Date.now(),
        ]);
      });
    } catch (err) {
      throw new Error(`Migration ${migration.version} (${migration.file}) failed: ${(err as Error).message}`, {
        cause: err,
      });
    }
    applied.push(migration.version);
  }

  return { applied, adopted };
}

export function rollbackPostgresMigration(db: PostgresBackend, dir: string = POSTGRES_MIGRATIONS_DIR): string | null {
  const byVersion = new Map(migrations(dir).map((migration) => [migration.version, migration]));
  const applied = appliedPostgresMigrations(db);
  const latest = applied[applied.length - 1];
  if (!latest) return null;
  const migration = byVersion.get(latest.version);
  if (!migration) throw new Error(`Cannot roll back ${latest.version}: its migration file is missing.`);
  if (!migration.down) {
    throw new Error(`Migration ${migration.version} has no down section and cannot be rolled back.`);
  }
  try {
    db.tx(() => {
      db.exec(migration.down);
      db.run('DELETE FROM schema_migrations WHERE version = ?', [migration.version]);
    });
  } catch (err) {
    throw new Error(`Rollback of ${migration.version} failed: ${(err as Error).message}`, { cause: err });
  }
  return migration.version;
}

export function postgresMigrationStatus(db: PostgresBackend, dir: string = POSTGRES_MIGRATIONS_DIR): MigrationStatus {
  const files = migrations(dir);
  const byVersion = new Map(files.map((migration) => [migration.version, migration]));
  const applied = appliedPostgresMigrations(db);
  const appliedVersions = new Set(applied.map((row) => row.version));
  const pending = files.filter((migration) => !appliedVersions.has(migration.version)).map((m) => m.version);
  const ledgerDisagrees = applied.some((row) => {
    const file = byVersion.get(row.version);
    return !file || file.checksum !== row.checksum;
  });
  return {
    applied,
    pending,
    current: applied[applied.length - 1]?.version ?? null,
    upToDate: pending.length === 0 && !ledgerDisagrees,
  };
}
