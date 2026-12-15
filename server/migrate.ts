/**
 * Forward-only SQL migration runner with checksums and reversibility.
 *
 * Every `.sql` file in `migrations/` is one migration. Sections are marked with
 * `-- +migrate up` and `-- +migrate down`; a file without markers is treated as
 * up-only (and therefore not reversible). Applied versions are recorded in
 * `schema_migrations` with a checksum of the file at the time it ran, so editing
 * a migration that has already shipped fails loudly instead of silently
 * diverging between environments.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';

export type MigrationDb = Pick<DatabaseSync, 'exec' | 'prepare'>;

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

const SECTION = /^--\s*\+migrate\s+(up|down)\s*$/i;
const FILE_NAME = /^(\d{3,})[_-]?(.+)\.sql$/;

export interface MigrationFile {
  version: string;
  name: string;
  file: string;
  up: string;
  down: string;
  checksum: string;
}

export interface AppliedMigration {
  version: string;
  name: string;
  checksum: string;
  applied_at: number;
}

export interface MigrationStatus {
  applied: AppliedMigration[];
  pending: string[];
  current: string | null;
  upToDate: boolean;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function splitSections(sql: string): { up: string; down: string } {
  const lines = sql.replace(/\r\n/g, '\n').split('\n');
  let mode: 'up' | 'down' | null = null;
  let sawMarker = false;
  const up: string[] = [];
  const down: string[] = [];
  for (const line of lines) {
    const marker = SECTION.exec(line.trim());
    if (marker) {
      sawMarker = true;
      mode = marker[1]!.toLowerCase() as 'up' | 'down';
      continue;
    }
    if (mode === 'down') down.push(line);
    else up.push(line);
  }
  if (!sawMarker) return { up: lines.join('\n').trim(), down: '' };
  return { up: up.join('\n').trim(), down: down.join('\n').trim() };
}

export function loadMigrations(dir: string = MIGRATIONS_DIR): MigrationFile[] {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const migrations: MigrationFile[] = [];
  for (const file of files) {
    const match = FILE_NAME.exec(file);
    if (!match) throw new Error(`Migration ${file} must be named <version>_<name>.sql`);
    const raw = readFileSync(join(dir, file), 'utf8');
    const { up, down } = splitSections(raw);
    if (!up) throw new Error(`Migration ${file} has no up section.`);
    migrations.push({
      version: match[1]!,
      name: match[2]!.replace(/[_-]+/g, ' ').trim(),
      file,
      up,
      down,
      checksum: sha256(raw.replace(/\r\n/g, '\n').trim()),
    });
  }
  const versions = new Set(migrations.map((migration) => migration.version));
  if (versions.size !== migrations.length) throw new Error('Duplicate migration versions found.');
  return migrations;
}

export function ensureMigrationsTable(db: MigrationDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    )
  `);
}

export function appliedMigrations(db: MigrationDb): AppliedMigration[] {
  ensureMigrationsTable(db);
  return db
    .prepare('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version')
    .all() as unknown as AppliedMigration[];
}

function tableExists(db: MigrationDb, name: string): boolean {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as
    { ok: number } | undefined;
  return row?.ok === 1;
}

export interface ApplyOptions {
  dir?: string;
  /**
   * Databases created before the migration system existed already contain the
   * baseline tables. Record the first migration as applied instead of trying to
   * recreate them, so an existing install upgrades in place.
   */
  baselineIfPopulated?: boolean;
}

export interface ApplyResult {
  applied: string[];
  adopted: string[];
}

export function applyMigrations(db: MigrationDb, options: ApplyOptions = {}): ApplyResult {
  const migrations = loadMigrations(options.dir);
  ensureMigrationsTable(db);
  const known = new Map(appliedMigrations(db).map((row) => [row.version, row]));
  const adopted: string[] = [];
  const applied: string[] = [];

  if (known.size === 0 && options.baselineIfPopulated && tableExists(db, 'users')) {
    const baseline = migrations[0];
    if (baseline) {
      db.prepare('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)').run(
        baseline.version,
        baseline.name,
        baseline.checksum,
        Date.now(),
      );
      known.set(baseline.version, {
        version: baseline.version,
        name: baseline.name,
        checksum: baseline.checksum,
        applied_at: Date.now(),
      });
      adopted.push(baseline.version);
    }
  }

  for (const migration of migrations) {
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
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.up);
      db.prepare('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)').run(
        migration.version,
        migration.name,
        migration.checksum,
        Date.now(),
      );
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* the statement may have failed before the transaction opened */
      }
      throw new Error(`Migration ${migration.version} (${migration.file}) failed: ${(err as Error).message}`, {
        cause: err,
      });
    }
    applied.push(migration.version);
  }

  return { applied, adopted };
}

export function rollbackMigration(db: MigrationDb, dir: string = MIGRATIONS_DIR): string | null {
  const migrations = new Map(loadMigrations(dir).map((migration) => [migration.version, migration]));
  const applied = appliedMigrations(db);
  const latest = applied[applied.length - 1];
  if (!latest) return null;
  const migration = migrations.get(latest.version);
  if (!migration) {
    throw new Error(`Cannot roll back ${latest.version}: its migration file is missing.`);
  }
  if (!migration.down) {
    throw new Error(`Migration ${migration.version} has no down section and cannot be rolled back.`);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(migration.down);
    db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(migration.version);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw new Error(`Rollback of ${migration.version} failed: ${(err as Error).message}`, { cause: err });
  }
  return migration.version;
}

export function migrationStatus(db: MigrationDb, dir: string = MIGRATIONS_DIR): MigrationStatus {
  const migrations = loadMigrations(dir);
  const byVersion = new Map(migrations.map((migration) => [migration.version, migration]));
  const applied = appliedMigrations(db);
  const appliedVersions = new Set(applied.map((row) => row.version));
  const pending = migrations.filter((migration) => !appliedVersions.has(migration.version)).map((m) => m.version);
  // A recorded migration whose file is missing or changed since it ran is not a
  // healthy, up-to-date schema: the ledger and the disk disagree, and running
  // the runner again would refuse or fail. Treat that as not up to date so
  // readiness can never report ready over it.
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
