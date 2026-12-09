# Milestone 36 — Release rehearsal (report)

Status: ✅ shipped as a rehearsal. One command now runs the production path on a single machine:
build, manifest, production boot, deploy gate, public endpoints, smoke suite, backup and restore,
and the migration set. The public deploy itself is still the operator's step, and the report says
exactly what it needs.

M35 was already complete when this milestone started: its report, roadmap row, traceability rows,
QA step, tests and gate were in place. Work moved to the next roadmap item, the first real deploy,
and took the part that can be finished without a host.

## 1. What shipped

| Part | Detail |
|---|---|
| Rehearsal | `scripts/rehearse.mjs` and `npm run rehearse`: builds the release, starts `server/index.ts` with `NODE_ENV=production` on a temporary SQLite database and port `REHEARSE_PORT` (default 8899), then runs fifteen checks and prints one line each. Exit code is non-zero on any failure |
| Checks | build and manifest; `/healthz`; `release -- --verify`; `/api/version` matching the manifest commit; `/status`; `/api/status` with migration `0021` and not down; `/metrics` 401 anonymous and 200 with the token; the full smoke suite; a short `METRICS_TOKEN` refusing to boot; backup; the snapshot; restore; `db status` current with nothing pending |
| Safety | the database, the backup directory and the build output are created in a temporary directory and removed at the end; the rehearsal never calls a provider and never writes outside that directory |
| Fix found by the rehearsal | `scripts/smoke.mjs` still expected 11 worlds and failed on the twelfth. It now expects 12 (hub + 11); the roadmap, traceability and MVP text that said 11 worlds were corrected the same way |
| Docs | this report, `MILESTONE-22-PLAN.md`, the roadmap row 36, traceability `R198`–`R200`, the QA script step 33, the README section, the runbook step and the test list |

## 2. Verification

| Command | Result |
|---|---|
| `npm run rehearse` | **15/15 checks passed**, exit 0 |
| `scripts/smoke.mjs` inside the rehearsal | **38 checks**, all pass |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **256 pass, 0 fail** (62.1 s) |
| `npm run build` | exit 0 (437.59 kB JS / 123.10 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

The rehearsal output, in order:

```
PASS  npm run release writes dist/release.json
PASS  the production server answers /healthz — http://127.0.0.1:8899
PASS  release --verify passes against the running build
PASS  /api/version reports the manifest commit — manifest 00cb8586…
PASS  /status page answers
PASS  /api/status reports the migrations — 0021
PASS  /api/status is not down — ok
PASS  /metrics refuses an anonymous scrape
PASS  /metrics serves a token scrape
PASS  scripts/smoke.mjs passes — 38 checks
PASS  a short METRICS_TOKEN refuses to boot
PASS  npm run backup writes a snapshot
PASS  the snapshot exists — multiverse-2026-12-09T20-45-47-602Z.db
PASS  npm run restore restores the snapshot
PASS  the migration set is current with nothing pending — 0021, 0 pending
15/15 checks passed
```

Separately, before the command was written, the same steps were run by hand against a production
process and a fresh SQLite file: `release --verify http://127.0.0.1:8788` passed, `/api/version`
reported commit `00cb858`, `/metrics` refused a short token at boot, the backup restored two users
and two characters, and `db rollback` then `db migrate` moved `0021` off and back on with nothing
pending.

## 3. Deviations and limits (stated, not hidden)

1. **Not a deploy.** No public host, domain, TLS certificate or provider account was used. The
   remaining steps are: choose a host, set `ALLOWED_ORIGINS`, `INTERNAL_TOKEN`, `REDIS_URL` and
   `METRICS_TOKEN`, run the container or the directory copy from the runbook, then run
   `npm run release -- --verify https://<host>` against the live target.
2. **SQLite in the rehearsal.** The command exercises the single-node SQLite path. The Postgres
   path is covered by the embedded-Postgres suite in `npm test`, not by the rehearsal, because a
   rehearsal must not need a database server.
3. **No container build.** There is no Docker or Podman daemon here, so the `Dockerfile` and
   `docker-compose.yml` are unchanged and unverified beyond review.
4. **One machine.** Latency, DNS, a reverse proxy and a real TLS terminator are not in the path.
5. **The M28 external pentest is still outstanding.** It needs an independent reviewer; nothing in
   this milestone changes that.

## 4. Files

New: `scripts/rehearse.mjs`, `docs/MILESTONE-22-PLAN.md`, `docs/MILESTONE-22-REPORT.md`.

Changed: `package.json` (the `rehearse` script), `scripts/smoke.mjs` (12 worlds),
`README.md`, `docs/PRODUCTION-RUNBOOK.md`, `docs/04-ROADMAP-AND-MVP.md`,
`docs/05-QA-AND-TRACEABILITY.md`, `docs/06-QA-SCRIPT.md`.

## 5. Next

The roadmap is complete through M36. What remains needs people or accounts outside this workspace:
the M28 external pentest and the first real deploy (host, domain, TLS, secrets). The rehearsal is
the gate to run before and after that deploy.
