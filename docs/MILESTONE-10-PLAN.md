# Milestone 10 Plan — Postgres Migration

**Roadmap:** M25 · **Theme:** move the authoritative store from a single SQLite file to a pooled Postgres primary with read replicas, without changing game rules.

**Status:** ✅ implemented. See `docs/MILESTONE-10-REPORT.md` for the evidence and the recorded
limitations.

## Goal

Make Postgres the production database while preserving the existing SQLite path for local development and the existing 131-test suite:

- one repository facade (`server/db.ts`) used by every service;
- a Postgres driver with a bounded primary pool and an optional replica pool;
- transactional operations pinned to one primary connection;
- explicit read-only queries routed to the replica, with primary fallback;
- a Postgres migration baseline equivalent to SQLite schema version 10;
- health and metrics that name the backend and pool state;
- real-Postgres tests covering auth, characters, combat, admin tuning, transaction rollback, replica reads, pooling, migration status and restart persistence.

## Architecture

The game services are synchronous and use `all`, `one`, `run`, `tx`, `audit`, `metaGet` and `metaSet`. Rewriting every service and route to async would be a separate refactor with a large blast radius. Instead:

```
game services / routes / scripts
            │
            ▼
    repository facade (server/db.ts)
       │                 │
       ▼                 ▼
 SQLite driver      Postgres driver
 (node:sqlite)      (server/pg.ts)
                          │
                    worker thread
                          │
                 ┌────────┴────────┐
                 ▼                 ▼
          primary pg Pool    replica pg Pool
```

The Postgres driver owns the asynchronous `pg` API in a worker thread and exposes the same synchronous repository contract. The main thread blocks for the duration of each query, exactly as it already blocks on `node:sqlite`; request concurrency remains the server's existing single-process model. The worker serializes commands and pins a transaction to one primary client.

This is deliberately a compatibility boundary, not a claim that blocking I/O is ideal. It keeps every game rule, transaction boundary and SQL statement unchanged while the persistence engine changes. A future async repository can replace the facade without touching gameplay code.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | unset | Postgres primary. When set, Postgres replaces SQLite. |
| `DATABASE_REPLICA_URL` | unset | Optional read replica. Reads explicitly marked as replica-safe use it. |
| `DATABASE_POOL_MAX` | `10` | Maximum connections in each pool. |
| `DATABASE_STATEMENT_TIMEOUT_MS` | `10000` | Server-side statement timeout. |
| `MULTIVERSE_DB` | `./data/multiverse.db` | SQLite path used when `DATABASE_URL` is unset. |

A malformed URL, replica without a primary, or out-of-range pool size fails boot with every configuration problem listed. Passwords are redacted from the startup log and `dbPath()`.

## Repository contract

- `all` / `one` — primary reads and all reads inside `tx`.
- `readAll` / `readOne` — replica-safe reads outside a transaction; fall back to the primary if the replica query fails.
- `run` — primary writes; returns `changes` and a best-effort `lastInsertRowid`.
- `tx` — `BEGIN`/`COMMIT`/`ROLLBACK` on one primary client, nested calls joined.
- `audit`, `metaGet`, `metaSet` — unchanged semantics.
- `schemaStatus`, `dbHealth`, `dbSizeBytes`, `dbPath`, `dbStats`, `tableCount`, `closeDb` — backend-neutral operational hooks.

Postgres errors are translated at the boundary so existing domain handlers keep working: unique violations become `UNIQUE constraint failed`, check violations become `CHECK constraint failed`, foreign-key violations become `FOREIGN KEY constraint failed`, and trigger exceptions keep their authored message.

## SQL compatibility

Runtime SQL stays portable:

- numbered Postgres parameters are generated from the existing `?` placeholders by a quote-aware scanner;
- `INSERT OR IGNORE` becomes `INSERT ... ON CONFLICT DO NOTHING`;
- integer columns are `BIGINT` in Postgres because epoch milliseconds exceed 32-bit range;
- JSON columns remain `TEXT` so the application contract does not change, with Postgres JSON checks in the schema;
- `COUNT`, `SUM` and numeric result types are parsed to JavaScript numbers;
- no query interpolates user input; parameters remain bound.

The Postgres schema is `migrations/postgres/0010_baseline.sql`, the final shape of SQLite migrations `0001`–`0010` (including generated friendship pairs, partial unique indexes, cascades, capacity triggers and the append-only ledger trigger). It records the same version `0010`, so health and readiness report the same schema generation. Future schema changes need a numbered Postgres file alongside the SQLite file; the two are kept in lockstep.

## Read replicas

Replica-eligible endpoints are public, non-personal snapshots:

- `GET /api/leaderboards`;
- `GET /api/arena/ladder`.

They use `readAll` outside transactions. Personal state, writes, migrations and admin reads stay on the primary so a player never reads their own stale balance or a just-saved tuning change. A replica failure falls back to the primary and increments a counter. `/api/metrics` reports `database.kind`, `database.pool`, `primaryQueries`, `replicaQueries` and `replicaFallbacks`.

## Migrations

`server/migrate-postgres.ts` mirrors the SQLite runner:

- `schema_migrations(version TEXT PRIMARY KEY, name TEXT, checksum TEXT, applied_at BIGINT)`;
- versions applied in order inside a transaction;
- checksum mismatch refuses to continue;
- a populated database without a ledger is adopted at `0010` rather than recreated;
- `db:status`, `db:migrate` and `db:rollback` work against either backend;
- `db:reset` refuses in production and uses `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` only with an explicit confirmation path.

`db:migrate` on Postgres applies the baseline on an empty database. The baseline has a working down section that drops every table and trigger it created.

## Testing

A new `tests/postgres.test.ts` starts a real embedded PostgreSQL 19 cluster (test dependency only), creates a throwaway database and boots the real server against it:

1. health reports `migrations.current = 0010`, Postgres and a bounded pool;
2. the full schema exists (tables, role default, content tuning, triggers);
3. register, character creation and state reads work through the translator;
4. combat starts and resolves through real Postgres transactions;
5. duplicate registration maps the Postgres unique violation to the existing 409;
6. admin tuning updates and a real encounter use the override; a mixed invalid patch writes nothing;
7. `/api/leaderboards` increments replica reads while writes stay primary;
8. restart persistence and the migration CLI (`status`, rollback, migrate) work;
9. pool/replica counters are visible in metrics.

`tests/sql.test.ts` covers placeholder numbering, quoted `?` handling and `INSERT OR IGNORE` conversion without a database.

The existing 131 SQLite tests remain the regression suite. M25 adds 10 Postgres tests, 4 SQL
translation tests and 1 configuration test, for 146 combined tests. `npm test` runs both backends;
`npm run verify` and the full gate run typecheck, lint, tests, formatting and the production build.

## Acceptance

1. `DATABASE_URL` selects Postgres for every service; unset keeps SQLite working.
2. All existing tests pass unchanged on SQLite.
3. The new Postgres suite passes against a real embedded Postgres server.
4. Writes and transactions use the primary; replica-safe reads use the replica; replica failure falls back.
5. `schema_migrations` is at `0010` and rollback/reapply works.
6. Health, readiness, metrics and startup logs identify the backend without leaking credentials.
7. `typecheck`, `lint`, `format:check`, `npm test` and `build` pass.

## Next

M26 — Hub scale-out: separate WebSocket process, Redis fanout and per-world shards.
