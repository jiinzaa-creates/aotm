# Backup, Restore and Data-Export Runbook (Batch 164)

This document is the honest answer to: if the database is lost, corrupted or
locked tonight, what survives, how is it restored, and how long does it take?
It extends `docs/MIGRATION-SAFETY.md` (Batch 162) and `docs/PRODUCTION-RUNBOOK.md`
(M30) with the backup and restore specifics. It does not repeat the migration
audit; it cross-references it.

## 1. What exists today

### 1.1 SQLite (local and single-host deployments)

- `scripts/backup.mjs` — `VACUUM INTO` snapshot, integrity-checked before it is
  kept, records `last_backup_at`, `last_backup_file`, `last_backup_bytes` in
  `meta`. Retains the newest `BACKUP_KEEP` (default 10) snapshots. Refuses to
  run when `DATABASE_URL` is set.
- `scripts/restore.mjs` — verifies integrity, the `schema_migrations` table and
  row counts before touching the live file; keeps a `*.pre-restore-<stamp>`
  safety copy; removes stale WAL files; verifies again. Refuses in production
  without `--force` and refuses when `DATABASE_URL` is set.
- `scripts/rehearse-restore.mjs` — runs the whole round trip against a fresh
  synthetic database in the system temp directory. It never touches a real
  database and refuses to run when `DATABASE_URL` is set.
- `npm run db:status`, `npm run db:migrate`, `npm run db:rollback` operate on
  SQLite or Postgres.

Coverage: every table, because the snapshot is the whole database file. Nothing
is excluded.

### 1.2 Postgres (production on Supabase free tier)

- In-repo: none. `scripts/backup.mjs` and `scripts/restore.mjs` deliberately
  refuse Postgres. `docs/PRODUCTION-RUNBOOK.md` §3 shows `pg_dump` /
  `pg_restore` commands for a self-managed primary.
- Provider: the repository documents that Supabase owns snapshots and PITR, but
  that statement is only true on paid plans. Checked against the Supabase
  documentation on 2026-12-15: the free plan has **no automatic backups and no
  PITR**. Pro keeps daily backups for 7 days; Team 14 days; Enterprise up to
  30 days; PITR is a paid add-on (about $100–$400 per month). A free project
  is also paused after 7 days of inactivity.
- Conclusion: production currently has **no automated backup**. The only copies
  that exist are any manual `pg_dump` an operator has run and stored elsewhere.
  This is the single most important finding of this audit.

### 1.3 Rebuild from scratch

A fresh environment can be stood up from the repository alone:

1. Install Node 24 (`.nvmrc`, `package.json` engines, CI, `render.yaml`,
   `Dockerfile` all pin 24).
2. `npm ci` (lockfile committed; CI and Render use `--no-audit --no-fund`).
3. Create the database and set `DATABASE_URL` (Postgres) or `MULTIVERSE_DB`
   (SQLite). Required variable names: `NODE_ENV`, `PORT`, `DATABASE_URL` or
   `MULTIVERSE_DB`. Optional: `DATABASE_REPLICA_URL`, `METRICS_TOKEN`,
   `INTERNAL_TOKEN`, `REDIS_URL`, `ALLOWED_ORIGINS`, `CROSS_SITE_ORIGINS`,
   `BACKUP_MAX_AGE_HOURS`, and the rest listed in `.env.example`.
4. `npm run build` then `npm run release` to write `dist/release.json`.
5. `npm run db:migrate` (or boot the server; migrations run at boot and
   readiness fails while one is pending).
6. `npm start` with `NODE_ENV=production`.
7. Grant an admin with `npm run admin -- grant <username>` (out-of-band by
   design; there is no HTTP route that can elevate a session).

Content is in the repository (`server/content/`), so no content restore is
needed. Seed data is optional and refuses production unless `--force` is
passed (`npm run seed:dev`).

What lives only in provider dashboards or someone's head today:

- The Supabase database password (`DATABASE_URL`).
- The Render service configuration and secret values.
- Any manual `pg_dump` location and schedule.
- The list of who currently holds admin rights.

### 1.4 Player data export and deletion

- `GET /api/account/export` — authenticated, rate-limited to 5 per hour per
  account. Returns one JSON object with the account and its characters (sheet,
  bag, equipment, quests, achievements, titles, faction, house, guild
  membership). No password hash, session token, IP or other player's row is
  selected. Writes one audit row with counts only. Tests in `tests/account.test.ts`
  assert no cross-player leakage.
- `POST /api/account/delete` — authenticated, rate-limited to 5 per hour per
  account. Requires the password and the exact username. Removes the account,
  its characters and every owned row in one transaction. Refusals change nothing.
- Retained after deletion, by policy: tombstones holding only the username and
  character names (lower-cased) with the date; old battles, ledger rows and
  letters keep their history with the deleted id nulled. Admin accounts cannot
  be deleted from the game (`admin_account` refusal); guild leaders must disband
  first. Documented to players in `web/src/panels/Legal.tsx` and Settings.

## 2. Restore path

### 2.1 SQLite

1. Stop the server process.
2. Identify the snapshot: `ls backups/multiverse-*.db` and pick the newest
   verified one. The status page and `/api/status` report the last recorded
   backup time.
3. `npm run restore -- backups/multiverse-<stamp>.db` (add `--force` only if
   `NODE_ENV=production`).
4. The script verifies the snapshot (integrity, `schema_migrations`, row counts),
   copies the live file to `*.pre-restore-<stamp>`, swaps, and verifies again.
5. `npm run db:status` to confirm the migration ledger is up to date; restart
   the server and check `/api/health/ready`.

Data-loss window: everything written after the snapshot's timestamp. Default
backup cadence in the runbook is hourly, so up to one hour; a manual restore
from an older snapshot loses more.

### 2.2 Postgres (production)

There is no in-repo restore. The only supported paths are provider snapshots
(paid plans only) or a manual `pg_restore` from a `pg_dump` an operator has
kept:

```bash
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" aotm-<date>.dump
```

After restore, run `npm run db:status` against the restored database and confirm
`upToDate: true` with zero pending migrations, then restart the service and check
`/api/health/ready`. Re-run `npm run release -- --verify <url>`.

Data-loss window: unknown and unbounded today, because there is no automated
backup. The honest statement is "everything since the last manual dump, or all
data if none exists."

### 2.3 Post-restore verification checklist

- `/api/health/ready` returns `ready: true` with `migrations.pending` zero.
- Row counts for `users`, `characters`, `inventory`, `guilds`, `mail` look
  sane against the last known numbers.
- `npm run db:status` reports the expected schema version (see
  `docs/MIGRATION-SAFETY.md`).
- A login smoke test with a real account succeeds.
- `/api/status` reports `ok` or `degraded` only because of backup age, never
  `down`.
- Ledger reconciliation: spot-check one recent trade or market row on each side.

## 3. Failure drills (on paper)

### (a) Database deleted or corrupted

- SQLite: recoverable from the newest snapshot; loss window is the time since
  that snapshot. A corrupt file is refused by `restore.mjs` without touching
  the live database (tested).
- Postgres (free tier): not recoverable from repo artifacts. The database is
  gone unless an operator has a manual `pg_dump`. Highest-leverage fix: a
  scheduled manual dump stored off-site, or upgrading to a paid plan with daily
  backups.
- Highest-leverage fix overall: automate and verify a backup that has been
  restored at least once.

### (b) A bad deploy corrupts data over several days before anyone notices

- SQLite: restore the last good snapshot taken before the deploy; everything
  written since is lost, including legitimate player progress.
- Postgres (free tier): same as (a); no point-in-time recovery on the free
  plan. A paid plan with PITR would reduce the loss window to about two
  minutes.
- Highest-leverage fix: point-in-time recovery (paid add-on) or daily backups
  plus a documented restore drill, and a migration safety review before each
  deploy (Batch 162 checklist).

### (c) Provider account locked or free tier withdrawn

- The Render service and the Supabase database are both on free tiers. If either
  account is locked or the free tier is withdrawn, the game stops and the data
  is unreachable until the account is restored or the data is exported.
- Recoverable only if a manual `pg_dump` exists outside the provider. The
  repository alone rebuilds an empty game (schema and content), not player data.
- Highest-leverage fix: an off-site copy of a recent dump in a place the
  operator controls, plus documented steps to point `DATABASE_URL` at a new
  database.

## 4. Proposed but not applied

These need an owner decision or money; they are not done in this batch.

- Upgrade Supabase to Pro (about $25 per month) for daily backups with 7-day
  retention. Owner decision: is player data worth $25 per month?
- Add the PITR add-on (about $100 per month for 7 days). Owner decision: is a
  two-minute recovery point objective worth $100 per month?
- Store a manual `pg_dump` off-site on a schedule the operator owns. Cost is
  storage only, but it needs a cron job or scheduler and a place to put the file.
  The repository deliberately contains no scheduler for production writes.
- Record a manual backup timestamp in `meta` after an operator-run dump, so the
  status page stops saying "no backup recorded". Risk: it could be recorded
  without a real dump existing. Only do this together with the dump step.
- Retention-policy changes for deleted accounts (for example keeping ledger rows
  longer, or purging them). These are owner and legal decisions, not engineering
  ones.

## 5. What could not be verified from repo artifacts alone

- Whether the live Supabase project has any backup or snapshot today. The free
  tier provides none by default, but an operator may have run a manual dump;
  this repository cannot see that.
- The Render service's current environment values, schedule or disk state.
- Whether `pg_dump` and `pg_restore` are installed on the operator's machine.
- The exact Supabase pooler host and password for the live project.

## 6. Batch 261 re-check (2026-12-19)

Re-read of the repository confirms the state above is unchanged: SQLite has
tested `backup.mjs`, `restore.mjs` and the synthetic round-trip rehearsal;
production Postgres on the Supabase free tier has no automated backup and no
Production restore has ever been rehearsed from repo artifacts. The smallest
free-tier-compatible proposal (owner decision, not enabled) is a manual
daily `pg_dump --format=custom --no-owner --file=<offsite path> "$DATABASE_URL"`
run by the operator, retaining at least 7 daily files off-site, with a monthly
`pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" <dump>`
rehearsal against a separate scratch database followed by the checklist in
§2.3. Commands use only the environment variable name; no connection string or
secret belongs in the repository.