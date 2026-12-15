# Production Runbook (M30)

How to build, deploy, back up, watch and explain a production deployment. Every command here exists
in the repository; nothing is aspirational.

## 1. Build and identify a release

```bash
npm ci
npm run verify                 # typecheck + lint + tests
npm run release                # builds the client, writes dist/release.json
```

`dist/release.json` records the package version, the content version, the git commit, the build time
and the Node version. The server reads it once and reports it on `GET /api/version`. Without the file
the process reports `source: "dev"` and no commit, so a development server can never pretend to be a
release.

Deploy gate, run after the new version is live:

```bash
npm run release -- --verify https://game.example.com
```

It compares version, content version and commit with the local manifest and exits 1 on any
difference. A stale container, a rolled-back bundle or a half-deployed pair fails here.

Before a deploy, `npm run rehearse` runs the same path locally against a temporary database: build,
manifest, production boot, the gate, the status endpoints, the metrics token, the smoke suite, a
backup and restore, and the migration set. It prints fifteen checks and exits 1 on any failure.

## 2. Deploy

**Container (reference):**

```bash
cp .env.example .env           # set INTERNAL_TOKEN, REDIS_URL, METRICS_TOKEN, ALLOWED_ORIGINS
docker compose up --build -d
docker compose run --rm app node --no-warnings scripts/db.mjs status
```

The image builds the client, installs production dependencies, runs as the non-root `node` user and
keeps SQLite under the `/data` volume. The game process and the gateway are the same image with
different commands. Migrations run automatically at boot and readiness fails while one is pending.

**Without containers:** build on the host, copy `dist/`, `server/`, `shared/`, `migrations/`,
`scripts/`, `package.json` and `node_modules` (production install) to the target, then run
`npm run db:migrate` and `NODE_ENV=production node --no-warnings server/index.ts` under a process
supervisor. Serve TLS in a reverse proxy and set `ALLOWED_ORIGINS` to the public hostname.

**Rollback:** redeploy the previous image or directory. The database is not rolled back automatically;
`npm run db:rollback` undoes one numbered migration, and its down section may delete data (for example
rows of an event channel). Roll back the code first and the schema only with a plan. Restore from a
backup when a migration must be reversed with its data.

## 3. Backups and restore

SQLite:

```bash
npm run backup                              # VACUUM INTO, integrity check, retention, freshness row
npm run restore -- backups/multiverse-<stamp>.db
```

`npm run backup` refuses when `DATABASE_URL` is set. Each success records `last_backup_at`,
`last_backup_file` and `last_backup_bytes` in `meta`, which is what monitoring and the status page
read. A snapshot older than `BACKUP_MAX_AGE_HOURS` (default 26) marks the service `degraded`.

Run it from cron or a systemd timer on the host:

```cron
15 * * * * cd /srv/aotm && MULTIVERSE_DB=/data/multiverse.db npm run backup >> /var/log/aotm-backup.log 2>&1
```

`npm run restore -- <snapshot>` verifies the snapshot first (integrity, `schema_migrations`, row
counts), keeps `<database>.pre-restore-<stamp>`, removes stale WAL files, swaps the file and verifies
the result. It refuses in production without `--force`, and refuses when `DATABASE_URL` is set.

Postgres: on Supabase's free tier there are no automatic backups and no PITR; see
`docs/BACKUP-AND-RESTORE.md` §1.2 and §4 before relying on this. For a
self-managed primary:

```bash
pg_dump --format=custom --no-owner --file=aotm-$(date +%F).dump "$DATABASE_URL"
pg_restore --clean --if-exists --no-owner --dbname="$DATABASE_URL" aotm-<date>.dump
```

Drill the restore monthly against a scratch database. A backup that has never been restored is a
hope, not a backup. The app's scripts deliberately refuse Postgres so they cannot snapshot or
overwrite the wrong store.

## 4. Monitoring

Scrape endpoint:

```yaml
scrape_configs:
  - job_name: aotm
    authorization:
      credentials: <METRICS_TOKEN>
    static_configs:
      - targets: ['game.internal:8787']
```

`/metrics` answers `404` when `METRICS_TOKEN` is unset, `401` with a missing or wrong bearer token and
`200` with the right one. The body is Prometheus text: `aotm_up`, `aotm_status_ok`, uptime, requests
by status, errors, sockets, memory, database up/bytes/rows, query totals and slow count, pending
migrations, content-version info and `aotm_backup_age_seconds`.

Suggested alerts:

| Alert | Expression | Why |
|---|---|---|
| Readiness failing | `aotm_status_ok == 0` for 5 min | database, migration or content fault |
| Error rate | `rate(aotm_http_errors_total[10m]) > 0` | crashes and 5xx paths |
| No scrape | `up{job="aotm"} == 0` for 3 min | process or network down |
| Stale backup | `aotm_backup_age_seconds > 93600` | backups stopped working |
| Slow queries | `rate(aotm_slow_queries_total[15m]) > 0.1` | index or query regression |
| Memory climb | `aotm_memory_rss_bytes` doubling over a day | leak or load change |

Uptime probe for a scheduler that only understands exit codes:

```bash
npm run probe -- https://game.example.com    # exit 0 healthy, 1 with the failing check in JSON
```

Existing operator feeds stay: `/api/metrics` (full JSON), `/api/admin/alerts` (audit anomalies) and
`npm run beta:report` (closed-beta funnel).

## 5. Status page

- `GET /status` — public HTML, no JavaScript, refreshes every 60 seconds.
- `GET /api/status` — the same report as JSON.

Checks are `database`, `migrations`, `content` and `backup`. Only the first three can make the page
`down`; a stale backup makes it `degraded`, and a deployment that has never backed up says "no backup
recorded" without claiming a fault. The HTML is cached for ten seconds, so a refresh loop cannot turn
the page into database load. It shows counts and versions only, never a player identifier.

## 6. Incident checklist

1. Open `/status` and `/api/health/ready`; read `checks`.
2. If the database is down, check the process, the volume and the disk.
3. If migrations are pending, the deploy did not finish: run `npm run db:migrate`, then restart.
4. If content is invalid, roll back the deploy; content errors refuse to serve.
5. If the backup is stale, run `npm run backup` and read the error it prints.
6. If only one content or balance change is wrong, use the Admin studio reset instead of a redeploy.
7. If players report a broken client, check `GET /api/version`; a stale bundle fails `--verify`.
8. Write down the timestamps. The status page reports state, not history.
