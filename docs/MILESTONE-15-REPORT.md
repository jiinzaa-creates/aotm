# Milestone 15 Report — Production Release (M30)

**Status:** ✅ implemented and gated in four sub-milestones. A release now has an identity, a deploy
check, a tested backup and restore path, a Prometheus scrape with documented alerts, an uptime probe
and a public status page. The container, compose and CI files are reviewed configuration: this
environment has no Docker daemon, so they were not built or run here.

## 1. What shipped

| Sub-milestone | Implementation |
|---|---|
| M30.1 Release identity | `server/release.ts` validates `dist/release.json` (version, content version, commit 7–40 hex, build time) once at boot; `GET /api/version` reports it with Node version, process start and `source`. `scripts/release.mjs` builds and writes the manifest, and `--verify <url>` fails when the target serves another version, content version or commit |
| M30.1 Pipeline files | `.github/workflows/ci.yml` (Node 24, `npm ci`, format, verify, build, manifest, artifact), multi-stage `Dockerfile` (non-root, `/data` volume, health check), `.dockerignore`, `docker-compose.yml` (game, gateway, Redis) |
| M30.2 Backups | `scripts/backup.mjs` writes `last_backup_at` / `last_backup_file` / `last_backup_bytes` to `meta` after a verified snapshot; retention and the Postgres refusal are unchanged |
| M30.2 Restore | `scripts/restore.mjs`: integrity, ledger and row-count checks on the snapshot, a pre-restore copy, stale WAL removal, a second integrity check, a production `--force` guard and a Postgres refusal |
| M30.3 Metrics | `GET /metrics` renders Prometheus text from the existing counters (up, status, requests by status, errors, sockets, memory, database, queries, slow queries, pending migrations, content info, backup age). Bearer `METRICS_TOKEN`, `404` when unset, `401` when wrong |
| M30.3 Probe | `scripts/probe.mjs <url>` checks readiness and identity, prints JSON and exits 1 on failure |
| M30.4 Status page | `GET /api/status` JSON and `GET /status` HTML from one report: database, migrations, content and backup checks, uptime, online, version and commit, migration state and backup time. Server-rendered, no script, ten-second cache, 60-second refresh |
| Config | `METRICS_TOKEN` (minimum 16 characters), `BACKUP_MAX_AGE_HOURS` (default 26, 1–8760) |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **203 pass, 0 fail** (84.8 s) |
| `npm run build` | exit 0 (415.12 kB JS / 118.21 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

New suites — **19 pass**:

- `tests/release.test.ts` (5): a manifest round-trips; a missing version, content version or build
  time and non-JSON are rejected; a short or non-hex commit is dropped, not trusted; without a
  manifest the process reports `source: dev` with no build time; with one it reports the released
  identity.
- `tests/monitoring.test.ts` (7): the scrape body has the expected families, valid labels and no
  `NaN`; label and HTML escaping; the bearer guard rejects missing, wrong and lowercase tokens; the
  status report names all four checks and stays up with no backup; a stale backup is `degraded` with
  the limit in the detail and a fresh one is `ok`; the page is self-contained with no script and
  carries the title, refresh and check rows; a hostile content version is escaped.
- `tests/backup.test.ts` (7): a real snapshot is verified and records freshness; retention keeps the
  newest two; a restore brings a deleted row back and keeps a `pre-restore` copy; a corrupt snapshot
  is refused with the live database unchanged; a missing snapshot is refused; a Postgres
  configuration is refused by both scripts.

API suite additions: `/api/version` matches the health content version, `/api/status` has the four
checks and `online`, `/status` is HTML with no `<script>`, and `/metrics` is `401` without the bearer
token and `200` with it.

Live drill on a production-mode server (port 8899, temporary SQLite file):

| Step | Observed |
|---|---|
| `npm run release -- --skip-build` | manifest 0.2.0, content 1.0.0, commit `4ce98c8…`, `source: manifest` |
| `npm run probe -- http://127.0.0.1:8899` | `ok: true`, `ready: true`, exit 0 |
| `npm run release -- --verify …` | `mismatches: []`, "the target serves this build", exit 0 |
| `/metrics` without token | `401`; with the token, text body starting `aotm_up 1` |
| `/api/status` | `status: "ok"`, four checks, backup "no backup recorded" |
| `/status` | `200 text/html`, badge "All systems normal", no script |
| `npm run release -- --verify` against a server serving a different manifest | exit 1: version, content version and commit all reported as mismatches |
| backup drill | snapshot 782336 bytes, integrity `ok`, retained 1; after restart `/metrics` had `aotm_backup_age_seconds 0` and the status check read `last backup 0m ago` |

## 3. Deviations and limits (stated, not hidden)

1. **The container was not built.** There is no Docker daemon here. `Dockerfile`, `.dockerignore` and
   `docker-compose.yml` are reviewed configuration with a health check and a non-root user, but they
   are unverified. The release, probe and verify scripts they call are tested on the host.
2. **The CI workflow was not run.** No GitHub runner is attached. It repeats the local gate
   (`format:check`, `typecheck`, `lint`, `test`, `build`, manifest, artifact) and nothing more.
3. **Postgres backup and restore stay with the provider.** No `pg_dump` is installed here and the
   scripts refuse a Postgres configuration on purpose. The runbook gives the commands and a drill;
   they are not executed by the gate.
4. **The backup freshness row lives in the database it describes.** A deployment on Postgres has no
   row, so the page says "no backup recorded" and does not degrade. That is honest but not coverage.
5. **Metrics are per process.** The scrape reports the game process it reaches. A gateway has its own
   `/health` counters and no scrape endpoint; a multi-process deployment needs one scrape target per
   process, which the runbook states.
6. **The status page has no history.** It reports the current state, not incidents or an uptime
   percentage. There is no incident store and no paging.
7. **`/status` is public by design.** It shows counts, versions and check details, never a player
   identifier, and it is cached for ten seconds; it is not protected by a token.
8. **Rollback is code-first.** No automatic schema rollback on deploy; the runbook requires a plan
   because a down section can delete data.
9. **No browser check.** The status page was fetched and inspected as HTML (`200`, title, badge, no
   script), not viewed in a browser. Its visual layout is unverified.

## 4. Files

New: `server/release.ts`, `server/monitoring.ts`, `scripts/release.mjs`, `scripts/restore.mjs`,
`scripts/probe.mjs`, `tests/release.test.ts`, `tests/monitoring.test.ts`, `tests/backup.test.ts`,
`Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.github/workflows/ci.yml`,
`docs/MILESTONE-15-PLAN.md`, `docs/MILESTONE-15-REPORT.md`, `docs/PRODUCTION-RUNBOOK.md`.

Changed: `server/routes.ts` (`/api/version`, `/api/status`, readiness moved to monitoring),
`server/index.ts` (`/metrics`, `/status`, cached page), `server/monitoring.ts` (readiness and migration
summary now live here), `server/config.ts` (`METRICS_TOKEN`, `BACKUP_MAX_AGE_HOURS`), `scripts/backup.mjs`
(freshness row), `shared/api.ts`
(`VersionResponse`, `StatusResponse`), `tests/api.test.ts`, `package.json`, `.env.example`,
`README.md`, `docs/04`, `docs/05`, `docs/06`, `docs/07`.

## 5. Next

M25–M30 are built. The release still cannot be called complete without the M28 external pentest (no
independent reviewer was available) and without a real deploy target to run the container and the
pipeline against. Those are the two open items, both stated in [PENTEST-SCOPE.md](PENTEST-SCOPE.md)
and this report.
