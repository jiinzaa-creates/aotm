# Milestone 10 Report — Postgres Migration (M25)

**Status:** ✅ implemented and gated. M25 moves the authoritative store behind a repository facade
that runs on SQLite by default and on a pooled Postgres primary when `DATABASE_URL` is set, with an
optional read replica for public snapshot reads.

## 1. What shipped

| Area | Implementation |
|---|---|
| Repository swap | `server/db.ts` is now a facade over `SqliteBackend` and `PostgresBackend`. Every service, route and script imports `all`, `one`, `readAll`, `readOne`, `run`, `tx`, audit/meta helpers, `schemaStatus`, `rollbackSchema`, `dbStats`, `dbKind`, `dbPath`, health/size/close. `DATABASE_URL` selects Postgres; unset keeps SQLite. |
| Synchronous contract | `server/pg.ts` owns a worker (`server/pg-worker.mjs`) with the real `pg` pools and blocks the caller on a `SharedArrayBuffer`. This preserves the existing synchronous game services instead of rewriting hundreds of functions to async. |
| Connection pooling | One bounded primary pool, plus one optional replica pool. `DATABASE_POOL_MAX` (default 10, 1–50), `DATABASE_STATEMENT_TIMEOUT_MS` (default 10s, 1–60s), idle/connection timeouts, application names, and a server-side `statement_timeout`. A transaction is pinned to one primary client. |
| Read replicas | `DATABASE_REPLICA_URL` (requires `DATABASE_URL`). Only explicit `readAll`/`readOne` calls are replica-eligible; `leaderboards()` and `arenaLadder()` use them. Personal state, writes, transactions, admin reads and health stay on the primary. A replica query failure increments a fallback counter and retries on the primary. |
| SQL compatibility | `server/sql.ts` translates the existing parameterised SQL at the repository boundary: quote/comment-aware `?` → `$n`, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, and scalar `MAX`/`MIN` → `GREATEST`/`LEAST`. Placeholder counts are validated before execution. |
| Error compatibility | `server/pg.ts` maps `23505`, `23514`, `23503`, `23502` and `22P02` to the SQLite-style messages existing domain handlers match, without hiding the constraint name. |
| Postgres schema | `migrations/postgres/0010_baseline.sql`: 49 base tables including `schema_migrations`, 3 triggers, 123 indexes. It mirrors the final SQLite `0001`–`0010` shape: generated friendship columns, partial unique indexes, cascades, BIGINT timestamps, JSON validity checks, guild/party capacity triggers and the append-only ledger trigger. Its down section drops the baseline. |
| Migration runner | `server/migrate-postgres.ts`: `schema_migrations` ledger, SHA-256 checksums, `baseline_populated` adoption, transactional up/down and status. `scripts/db.mjs` runs `status`, `migrate`, `rollback` and `reset` against either engine. |
| Observability | `/api/health`, `/api/health/ready` and `/api/metrics` report backend kind, schema version, primary/replica pool totals and read/fallback counters. Startup logs the backend and a credential-free database location. |
| Operations | `.env.example`, README, technical/schema/QA/infrastructure docs updated. `scripts/backup.mjs` refuses to run when `DATABASE_URL` is set and directs operators to provider snapshots or `pg_dump`/`pg_basebackup`. |

## 2. Configuration

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | unset | Postgres primary; replaces SQLite |
| `DATABASE_REPLICA_URL` | unset | Optional replica for public snapshot reads; requires a primary |
| `DATABASE_POOL_MAX` | `10` | Maximum connections per pool |
| `DATABASE_STATEMENT_TIMEOUT_MS` | `10000` | Postgres server-side statement timeout |

The config loader rejects non-Postgres schemes, malformed URLs, a replica without a primary, and
out-of-range pool/timeout values. Production without Postgres logs a warning that SQLite is not an
HA store.

## 3. Schema and migration evidence

The Postgres baseline was inspected after a fresh reset:

```
tables=49 triggers=3 indexes=123
```

`tests/postgres.test.ts` additionally checks the domain tables, foreign keys, JSON checks, the
guild/party capacity triggers, the append-only ledger trigger and the generated friendship pair
columns. The same suite drives the CLI through `status` → `rollback` (zero `users` tables) →
`migrate` (one `0010` ledger row).

## 4. Verification

Full gate, run after the final edits:

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0, no warnings |
| `npm run format:check` | exit 0 |
| `npm test` | **146 pass, 0 fail** (41.7 s) |
| `npm run build` | exit 0 (client bundle 378.84 kB / 109.47 kB gzip) |

Test composition:

- 131 pre-existing SQLite tests pass unchanged.
- `tests/sql.test.ts` — 4 tests: placeholder numbering, quoted/commented `?`, `INSERT OR IGNORE`, scalar `MAX`/`MIN`.
- `tests/infra.test.ts` — 1 new configuration test; 17 total in the file.
- `tests/postgres.test.ts` — 10 tests against a real embedded PostgreSQL 19 cluster: health/version/pool, baseline schema and constraints, registration and character creation, player refusal and admin role, tuning reaching a real encounter, mixed-patch rollback, replica-routed leaderboard reads, boot with an unreachable replica and primary fallback, restart persistence, and migration CLI status/rollback/reapply.

Manual checks beyond the suite:

- `DATABASE_URL=postgres://postgres@127.0.0.1:55432/aotm_reset_probe npm run db:migrate` → `0010`.
- `npm run db:reset` against that disposable Postgres database dropped and recreated it, then applied `0010` with 0 pending.
- `npm run backup` with `DATABASE_URL` set exited 1 with the Postgres guidance instead of writing a SQLite file.
- Booting with `DATABASE_REPLICA_URL` pointed at a closed port succeeded, and a leaderboard read
  incremented the fallback counter and returned from the primary; this is covered by the suite.

The first gate run also caught a test-harness race: suites share one throwaway SQLite database, and
concurrent faction-war/world-boss writes made one assertion flaky. `scripts/test.mjs` now runs test
files with `--test-concurrency=1`; the failure did not recur and the suite passed at 146/146.

## 5. Files

New:

- `server/pg.ts`, `server/pg-worker.mjs`, `server/sql.ts`, `server/migrate-postgres.ts`
- `migrations/postgres/0010_baseline.sql`
- `tests/postgres.test.ts`, `tests/sql.test.ts`
- `docs/MILESTONE-10-PLAN.md`, `docs/MILESTONE-10-REPORT.md`

Changed:

- `server/db.ts`, `server/config.ts`, `server/routes.ts`, `server/index.ts`
- `server/game/social.ts`, `server/game/arena.ts`
- `shared/api.ts`, `scripts/db.mjs`, `scripts/backup.mjs`, `scripts/persist-probe.mjs`, `scripts/test.mjs`
- `package.json`, `package-lock.json`, `.env.example`, `README.md`
- `docs/01`, `02`, `03`, `04`, `05`, `06`, `07`, `08`

## 6. Limitations (stated, not hidden)

1. **The bridge blocks the caller.** The pool is real and bounded, but the main Node thread waits for
   each query. The process therefore has one database-bound execution lane; M25 removes the SQLite
   single-file limit but does not make the server horizontally scalable. The worker boundary is the
   seam for an async repository if throughput demands it.
2. **Replica scope is deliberately narrow.** Only public leaderboards and the arena ladder use the
   replica. There is no lag monitor, read-your-writes guarantee, or automatic promotion. A stale
   replica can return a stale public ranking; a failed replica read falls back to the primary.
3. **The Postgres schema is a single baseline, not a data migration.** It records `0010`, matching
   SQLite's current generation, but it does not reproduce the ten-file migration history, and there
   is no automated SQLite → Postgres row copy. Switching an existing deployment needs a one-off
   export/import; booting against a new Postgres database starts with empty domain tables. Future
   schema changes need a numbered file in both trees.
4. **The replica test proves routing, not physical replication.** It uses a second pool against the
   same embedded server because the bundled Postgres has no `pg_basebackup` or `pg_dump`. Production
   replicas must be operated separately, and their lag is not asserted by this suite.
5. **Postgres backups are not scripted.** The repository refuses to pretend a SQLite `VACUUM INTO`
   snapshot covers a remote primary; use provider PITR/snapshots or `pg_dump`/`pg_basebackup`.
6. **No external pooler.** Each Node process opens its own pool; PgBouncer or a managed pooler is an
   operational choice left for deployment.
7. **Read paths that are not replica-safe still use the primary.** Market browse, profiles and any
   personal state are primary reads by design until their staleness policy is defined.
8. **The embedded test server is PostgreSQL 19 beta.** The schema targets PostgreSQL 14+ syntax and
   features (`GENERATED ... STORED`, partial indexes, `WITH (FORCE)` in the reset CLI), but 14/15/16
   were not separately exercised here.

## 7. Next

M26 — Hub scale-out: separate WebSocket process, Redis fanout and per-world shards. M27 adds query
profiling, payload trimming and a 200-socket load test; M25's pool metrics are the starting signal.
