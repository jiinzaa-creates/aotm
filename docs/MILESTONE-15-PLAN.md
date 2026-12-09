# Milestone 15 Plan — Production Release (M30)

**Goal:** a release can be built, identified, deployed, backed up, watched and explained to players,
using the tooling the earlier milestones already ship. Four sub-milestones, each gated on its own.

## What already exists

| Area | Already built | Gap this milestone closes |
|---|---|---|
| Build | `npm run build` (Vite → `dist/`), `npm run verify` | No release identity, no manifest, no way to prove what is running |
| Deploy | `npm start`, `npm run gateway`, `HUB_MODE=remote`, baud migrations at boot | No container, no pipeline file, no deploy/verify step |
| Backups | `scripts/backup.mjs` (SQLite `VACUUM INTO`, integrity check, retention) | No restore command, no freshness record, no Postgres story beyond refusal |
| Monitoring | `/api/health`, `/api/health/ready`, `/api/metrics`, nine alert rules, load test | No scrape format, no uptime probe, no documented alert rules |
| Status | none | No public page, no JSON for one |

## Sub-milestones

### M30.1 — Release pipeline

- `server/release.ts` reads a build manifest (`dist/release.json`) once and validates it: version,
  content version, commit (7–40 hex), build time. No manifest means a development build, and the
  response says so instead of inventing a commit.
- `GET /api/version` is public and returns the identity a deploy check needs: version, content
  version, commit, build time, Node version, process start time and `source`.
- `scripts/release.mjs` (`npm run release`) builds the client, writes the manifest with the real git
  commit, and `--verify <url>` compares a deployed target's `/api/version` with the local manifest,
  exiting non-zero on a mismatch. That is the deploy gate: a stale container or a rolled-back bundle
  fails the check.
- `.github/workflows/ci.yml`: Node 24, `npm ci`, format check, `npm run verify`, build, artifact.
- `Dockerfile`, `.dockerignore`, `docker-compose.yml` (game, gateway, Redis) as a reference
  deployment: multi-stage build, non-root user, a `/data` volume for SQLite, a health check against
  `/api/health/ready`.

Acceptance: the manifest round-trips; an invalid commit or missing field is rejected; `/api/version`
reports `source: dev` without a manifest and `source: manifest` with one; `--verify` passes against a
live server built from the same tree and fails against a different content version. The container and
workflow files are configuration only — neither runs in this environment.

### M30.2 — Backups and restore

- `scripts/backup.mjs` records the result in `meta` (`last_backup_at`, `last_backup_file`,
  `last_backup_bytes`) so monitoring and the status page can report freshness without guessing.
- `scripts/restore.mjs` (`npm run restore -- <snapshot>`) verifies the snapshot before touching
  anything (`integrity_check`, `schema_migrations` present, row counts), keeps a `pre-restore` copy of
  the current database, swaps the file and clears stale `-wal`/`-shm`. It refuses in production
  without `--force` and refuses when `DATABASE_URL` is set.
- Postgres stays with the provider: the scripts refuse rather than pretend. The runbook gives the
  `pg_dump`/PITR commands and the restore drill.

Acceptance: a snapshot restores a deleted row; a corrupt snapshot is refused with no change to the
live file; retention keeps the newest N; `meta` freshness is written after a successful backup.

### M30.3 — Monitoring

- `server/monitoring.ts` renders Prometheus text from the existing counters: uptime, requests by
  status, errors, sockets, memory, database up and size, query totals and slow count, pending
  migrations, backup age and content version as a labelled gauge.
- `GET /metrics` is scrape-friendly but not public: it answers only with
  `Authorization: Bearer $METRICS_TOKEN` (at least 16 characters) and returns `404` when no token is
  configured, so an unconfigured deployment does not expose counters.
- `scripts/probe.mjs <url>` (`npm run probe -- <url>`) checks readiness and identity and exits
  non-zero on failure, so cron, a container orchestrator or an external monitor can use it.
- Documented alert rules for the four things that matter: readiness failing, a 5xx rate, a stale
  backup and slow queries.

Acceptance: the text body is valid exposition format with escaped labels and no `NaN`; the endpoint
is `404` without a token, `401` with a wrong token and `200` with the right one; the probe exits
non-zero against a stopped server and zero against a healthy one.

### M30.4 — Status page

- `GET /api/status` (public JSON) and `GET /status` (public HTML, no script, 60-second refresh) show
  the overall state, the individual checks, uptime, online players, version and commit, migration
  state and backup age. The HTML is rendered on the server from the same report the JSON uses, cached
  for ten seconds so a refresh loop cannot hammer the database.
- Only hard checks (database, migrations, content) can make the page `down`; a stale backup makes it
  `degraded`. A missing backup is reported honestly as "no backup recorded" without pretending the
  service is broken.

Acceptance: `/api/status` has the documented shape; `/status` contains the title, the checks and no
`<script>`; an unhealthy database or a pending migration is visible; the page still renders when the
commit or backup is unknown.

## Order and gating

| Step | Depends on | Gate |
|---|---|---|
| M30.1 release identity | — | `tests/release.test.ts`, `/api/version` in the API suite, `npm run build` |
| M30.2 backup and restore | — | `tests/backup.test.ts` (real scripts, temp files) |
| M30.3 monitoring | M30.2 freshness | `tests/monitoring.test.ts`, token checks in the API suite, a probe run |
| M30.4 status page | M30.2, M30.3 | `/api/status` and `/status` in the API suite |

## Out of scope

- A hosted deploy target, DNS, TLS or a real container build: no Docker daemon or registry is
  available here. The files are reviewed configuration, and the report says they are unverified.
- Kubernetes, autoscaling, blue/green orchestration and a CDN.
- Postgres physical backups run from the app host; the provider owns them.
- Incident management and on-call rotation. The status page reports state; it does not page anyone.

## Risks

| Risk | Mitigation |
|---|---|
| A stale container serves an old bundle | `/api/version` plus `npm run release -- --verify <url>` fails the deploy |
| Restore overwrites the wrong database | Integrity and schema checks first, a `pre-restore` copy, an explicit `--force` for production |
| Metrics leak operational detail | Bearer token, `404` when unconfigured, no player identifiers in the body |
| The status page becomes a database load source | Ten-second cache and a 60-second refresh |
| A missing backup reads as healthy | Separate check with an explicit "no backup recorded" detail |
| Docker/CI drift | Documented as unverified in this environment; the verify gate itself is tested |
