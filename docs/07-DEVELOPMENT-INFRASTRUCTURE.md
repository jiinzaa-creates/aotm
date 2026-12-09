# AGE OF THE MULTIVERSE — Development Infrastructure

Milestone 2 deliverable. Describes how the application is configured, built, migrated, observed,
tested and extended. It documents what the repository actually does; where a capability is absent it
says so.

---

## 1. Runtime and toolchain

| Concern | Decision | Notes |
|---|---|---|
| Runtime | Node.js 24+ | Native TypeScript type-stripping: the server runs `.ts` directly, no build step |
| Database | SQLite (`node:sqlite`, `DatabaseSync`) by default; Postgres 14+ when `DATABASE_URL` is set | SQLite: WAL, `foreign_keys=ON`, `synchronous=NORMAL`, `busy_timeout=5000`. Postgres: `pg` primary/replica pools, `DATABASE_POOL_MAX`, statement timeout |
| Server | `node:http` + hand-written router | No framework; routing, cookies, limits and static files in `server/http.ts` |
| Realtime | `ws` | One hub, upgrade handled on `/ws` |
| Client | React 19 + Vite 7, hand-written CSS | SPA, dev proxy for `/api` and `/ws` |
| Tests | `node:test` | Unit, infrastructure and end-to-end against a real server |
| Lint / format | ESLint 9 (flat config) + Prettier 3 | Correctness rules only; formatting is Prettier's job |

`.nvmrc` pins the major version; `package.json` `engines.node` declares `>=24`. The lockfile is
authoritative: `npm ci` reproduces the exact dependency tree.

The production server has **no bundling step**. `npm start` runs `server/index.ts` with
`NODE_ENV=production` and serves the prebuilt `dist/` for non-API requests.

---

## 2. Configuration

Every setting is read exactly once, validated, and frozen into a `Config` object in
`server/config.ts`. Invalid values stop the boot with **all** problems listed together rather than
failing on first use.

```ts
import { config } from './config.ts';
config.port;          // number, validated 1..65535
config.isProduction;  // NODE_ENV === 'production'
config.allowedOrigins;// string[] — hostnames accepted as a same-origin POST target
```

| Variable | Default | Validation | Used by |
|---|---|---|---|
| `NODE_ENV` | `development` | one of `development`,`test`,`production` | config, cookie `Secure` flag, static serving |
| `PORT` | `8787` | integer 1–65535 | `server/index.ts` |
| `HOST` | `0.0.0.0` | string | `server/index.ts` |
| `MULTIVERSE_DB` | `./data/multiverse.db` | string | SQLite path when `DATABASE_URL` is unset |
| `DATABASE_URL` | *(none)* | `postgres://` or `postgresql://` URL | selects the Postgres backend |
| `DATABASE_REPLICA_URL` | *(none)* | Postgres URL; requires `DATABASE_URL` | public leaderboard and arena-ladder reads |
| `HUB_MODE` | `embedded` | `embedded` or `remote` | whether `/ws` is served here or by the gateway |
| `REDIS_URL` | *(none)* | `redis://` or `rediss://` | hub fan-out; required when `HUB_MODE=remote` |
| `INTERNAL_TOKEN` | *(none)* | ≥16 characters | bearer secret for gateway → game calls |
| `GATEWAY_PORT` / `GATEWAY_SHARDS` / `GATEWAY_SHARD` | `8788` / `1` / `0` | port, total shards, this shard | gateway listen and world ownership |
| `GAME_HTTP_URL` | `http://127.0.0.1:$PORT` | URL | where the gateway posts presence and client frames |
| `DATABASE_POOL_MAX` | `10` | integer 1–50 | connections per primary/replica pool |
| `DATABASE_STATEMENT_TIMEOUT_MS` | `10000` | integer 1000–60000 | Postgres statement timeout |
| `MULTIVERSE_DIST` | `./dist` | string | static serving |
| `ALLOWED_ORIGINS` | *(none)* | hostname[:port] list | CSRF origin check |
| `LOG_LEVEL` | `debug` (`info` in production) | `debug`\|`info`\|`warn`\|`error` | logger |
| `MAX_BODY_BYTES` | `131072` | integer 1024–8 MiB | body reader |
| `SESSION_TTL_HOURS` | `336` | integer 1–8760 | session creation/refresh |
| `CHARACTER_LIMIT` | `4` | integer 1–24 | character creation |
| `RATE_LIMIT_USER` | `240` | integer per 60 s | authenticated requests |
| `RATE_LIMIT_IP` | `600` | integer per 60 s | all requests |
| `RATE_LIMIT_AUTH` | `10` | integer per 10 min | register/login attempts |
| `VITE_ALLOWED_HOSTS` | *(none)* | hostname list | Vite dev server; `npm run dev` also uses it as `ALLOWED_ORIGINS` |
| `MULTIVERSE_BACKUP_DIR` / `BACKUP_KEEP` | `./backups` / `10` | integer | backup script |

Non-fatal advice (for example an empty `ALLOWED_ORIGINS` in production) is logged at boot as
`config_warning` instead of blocking a deployment.

**No machine-specific value is committed.** Preview hostnames change on every restore and are passed
in at launch through the environment.

---

## 3. Module boundaries

```
server/
  config.ts   validated environment
  logger.ts   structured logs, redaction, metrics
  errors.ts   AppError hierarchy + wire mapping
  validate.ts request-body schemas
  migrate.ts  SQLite migration runner (checksums, rollback, adoption)
  migrate-postgres.ts  Postgres migration runner
  db.ts       repository facade: SQLite or Postgres, transactions, health
  pg.ts       synchronous bridge over the worker-owned pg pool
  pg-worker.mjs  primary/replica pools and transaction pinning
  http.ts     router, cookies, CSRF, rate limits, static files
  auth.ts     accounts, sessions
  hub.ts      WebSocket presence, chat, PMs
  routes.ts   HTTP API surface (thin controllers)
  core.ts     domain types + deterministic utilities
  game/       gameplay services (combat, world, inventory, quests, loot, shop, social, state)
  content/    data packs + boot-time integrity validation
shared/       wire contracts imported by server and client
web/src/      client: screens, panels, hooks, styles, glyphs
tests/        node:test suites
scripts/      dev runner, db CLI, seed, backup, test runner, smoke, probes
migrations/   numbered SQL with up/down sections
docs/         design, technical, schema, roadmap, QA, infrastructure, reports
```

Rules of the layout:

- `routes.ts` validates shape, calls a service, and returns state. It contains no game rules.
- `game/*` owns rules and persistence for its area; it throws `HttpError` rather than returning
  error codes.
- `content/*` is pure data; adding a world, enemy or item never requires touching `game/` or the
  schema.
- `shared/*` holds only wire contracts (no logic, no imports from `server/` or `web/`).
- The client never imports server modules; it talks HTTP and WebSocket only.

---

## 4. Error handling

`AppError` (`server/errors.ts`) is the only error type allowed to cross the HTTP boundary. It carries
an HTTP status, a stable `code`, optional safe `details`, and an `expose` flag.

| Class | Status | Typical use |
|---|---|---|
| `BadRequestError` / `HttpError(400, …)` | 400 | malformed or impossible request |
| `UnauthorizedError` | 401 | no session |
| `ForbiddenError` | 403 | ownership, origin, gate |
| `NotFoundError` | 404 | unknown character, item, listing |
| `ConflictError` | 409 | duplicate username, already-claimed reward |
| `RateLimitError` | 429 | bucket exhausted; includes retry seconds |
| `ValidationError` | 400 | schema failure, `details.issues[]` with field paths |

Anything else that escapes a handler is logged with a bounded stack as `request_crashed` and
returned to the caller as `{ error: { message: "Internal server error.", code: "internal" } }`. A
5xx `AppError` message is also replaced, so SQL text or file paths cannot leak.

Wire shape (from `shared/api.ts`):

```json
{ "error": { "message": "Requires level 5.", "code": "low_level", "details": null, "requestId": "a1b2c3d4" } }
```

`requestId` matches the `X-Request-Id` response header and the corresponding log line.

---

## 5. Logging and metrics

One JSON object per line. `debug`/`info` go to stdout; `warn`/`error` to stderr.

```json
{"service":"aotm","level":"info","time":"2026-12-07T03:41:29.062Z","event":"server_ready","port":8787,"env":"development"}
```

Conventions:

- `event` is a stable, greppable name (`server_ready`, `request`, `request_crashed`, `csrf_rejected`,
  `database.migrations_applied`, `shutdown`).
- Fields are structured data, never interpolated prose.
- Values under `password`, `pass_hash`, `token`, `session`, `cookie`, `secret`, `authorization`,
  `*.hash`, `api_key` and `private_key` are replaced with `[redacted]` at any depth before writing.
- Errors are logged with at most six stack frames.

In-process counters (`metricsSnapshot()`) feed `GET /api/metrics`: request count, responses by
status, unexpected errors, last error time, sockets opened/closed, RSS and heap, database bytes,
row counts and migration state. The counters are per process; a multi-node deployment would need an
external aggregator, which is out of scope until the scaling milestone.

### 5.1 Query profiling

`server/profiling.ts` times every `all`, `one`, `run`, `readAll` and `readOne` call at the
`server/db.ts` facade, so both SQLite and the synchronous Postgres worker are covered. Statements
group by a whitespace-normalised key (160 characters) in a map bounded at 200 entries; the overflow
is reported as `truncated`, while global totals keep counting. `GET /api/metrics.queries` returns
`total`, `avgMs`, `maxMs`, `slowQueries`, `slowMs` and the ten statements with the most total time.

A statement at or above `SLOW_QUERY_MS` (default 100, 1–60000) emits one `slow_query` warning per
statement per five seconds with its duration and normalised SQL. Queries are parameterised, so no
player value enters the key or the log. Counters are since boot and live in the game process.

### 5.2 Payloads and caching

- API JSON over 1 kB is gzipped when the client accepts it; every JSON response sends `Vary:
  Accept-Encoding` so a shared cache cannot mix forms.
- Static text, JS, CSS, JSON and SVG over 1 kB are gzipped and cached by path and validator (64
  entries). A rebuild changes the validator and therefore the key.
- Static files carry a weak `ETag` (`W/"<size>-<mtime>"`) and answer `304`; hashed `assets/*` keep
  `public, max-age=31536000, immutable`, while `index.html` stays `no-cache` so a deploy is seen.
  `HEAD` returns headers only.
- `/api/bootstrap` is content-versioned: `ETag: "bootstrap-<CONTENT_VERSION>"` and `public,
  max-age=300`. `/api/codex` follows the live tuning overlay and stays uncached; personal state is
  always `no-store`.

### 5.3 Security headers and anomaly alerts

Every API and static response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`,
`Permissions-Policy: camera=(), microphone=(), geolocation=()` and `Cross-Origin-Opener-Policy:
same-origin`. API responses add `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
The shell policy allows only the app's own scripts and styles, with `object-src 'none'`,
`base-uri 'self'` and `form-action 'self'`; `frame-ancestors *` is deliberate so preview panels can
embed the game. `Strict-Transport-Security` is added only in production.

`server/game/alerts.ts` maps `audit_log` rows onto nine threshold rules (role changes, bans,
 sign-outs, gold/XP/item grants, sheet edits, content edits, failed sign-ins). `GET /api/admin/alerts`
returns the firing rules and the rule table; a 60-second sweeper logs each rule once per 15-minute
bucket. A failed login writes `auth_failed` with the attempted name and IP, never the password.
Alerts are detection aids: they count allowed actions, they do not replace review, and the audit
 table is not tamper-proof against a database administrator.

### 5.4 Beta telemetry

`telemetry_event` (`0014`) is an append-only milestone log: `at`, a closed event name, optional
`char_ref` and `user_ref` opaque ids, and a bounded `props_json`. Eight events are recorded at single
server-side points — `account_created` (register), `character_created` (POST /api/characters),
`encounter_started` (`beginEncounter`), `combat_victory` / `combat_defeat` (`performAction`),
`level_up` (`grantXp`), `quest_claimed` (`claimQuest`) and `world_entered` (`travel`, only when the
world changes). `boundProps` keeps at most eight short snake_case keys with 80-character strings and
a 512-byte bag; the table repeats the length limits as CHECK constraints.

There is no name, e-mail, IP or chat text in a row, and no foreign keys, so a deleted account keeps
the counts it contributed. A write failure is logged as `telemetry_write_failed` and never fails the
game action. `pruneTelemetry(TELEMETRY_RETENTION_DAYS)` runs every six hours; the default retention is
90 days and the range is 1–3650.

`GET /api/admin/beta?days=7|14|30` (admin only, 1–90 days) returns the seven-step onboarding funnel
(distinct accounts per step, conversion from the previous step and drop-off), a balance sweep (level
bands, fight starts, wins, losses, win rate, gold total and average, open listings) and active
accounts per day. `npm run beta:report` prints the same aggregates as text. Every figure is a plain
count or average in `server/game/beta.ts`; there is no scoring or prediction.

---

### 5.5 Cosmetics store

`server/content/cosmetics.ts` is the catalog: four slots (outfit, mount, aura, frame), twelve
items, a gold price and a two-colour palette each. `server/content/index.ts` validates it at
boot. `server/game/cosmetics.ts` is the only writer: `cosmetic_owned` is keyed by
`(user_id, cosmetic_id)` so ownership is account-wide, and `cosmetic_equipped` is keyed by
`(character_id, slot)` so a character wears one item per slot. The price always comes from the
catalog, gold leaves in the same transaction that records the purchase, and every buy, equip
and unequip writes an audit row. There is no stat column: a cosmetic changes the view and
nothing else. Real-money purchase is not implemented; `price_paid` is kept so a future
purchase ledger can reuse it.

### 5.6 Seasonal cosmetic pass

`server/content/pass.ts` is the season: a 28-day window from the arena epoch, six tier
thresholds, six reward ids and the point weight of each telemetry event. `server/game/pass.ts`
is the only writer. `season_progress` is a ledger per account and season: it holds the points
already counted and the highest telemetry row id counted, so a read adds only new rows inside
the window and the same event is never worth points twice. `day_start` and `day_points` cap an
account at `PASS_DAILY_CAP` (400) points per UTC day; the rows above the cap are marked counted
and forfeited, so a long session cannot skip the track. A claim needs the tier reached and
unclaimed, then inserts `cosmetic_owned` with `price_paid = 0` and a `pass.claim` audit row, so
a reward is owned exactly like a purchase. A pass item cannot be bought: the store answers
`not_for_sale`. The pass reads beta telemetry (`user_ref`); nothing else writes progress.

### 5.7 Player housing

`server/content/housing.ts` is the catalog: three house types with a price, a slot count and a
chest size, and ten furniture pieces in six categories. `server/game/housing.ts` is the only
writer. `houses` is keyed by `char_id`, the type sets the size and the schema caps slots at 12;
`house_furniture_owned` counts pieces, `house_furniture_placed` puts one piece in one numbered
slot, and `house_storage` keeps an inventory row by its own id and JSON so a withdrawn item is the
same instance. Visits are read-only and never expose the chest contents. No housing code touches a
character stat, and every action writes an audit row. `houses.name` is optional and capped at 40
characters; `renameHouse()` cleans it and only the owner can call it. `house_guestbook` keeps one
row per visitor per house with a 1–160 character note; `signGuestbook()` refuses the owner's own
book, and both the owner view and the visit view return the newest 25 notes plus the total.

### 5.8 Cross-server bosses

`server/content/crossboss.ts` is the catalog: three bosses, each with two or three rendezvous
points in different worlds, a shared health pool, a respawn time and reward tiers. A rendezvous
must not sit at a world-boss, cross-boss or location-boss door. `server/game/crossboss.ts` creates
the `world_bosses` row under the cross boss id and reads the per-world board; the existing
`worldBossAtLocation()`, combat, settlement and respawn path carry the fight. `boss_damage.world_id`
records the first world that struck a character's row, so the reachable instance and the board agree.
The game state is still one authoritative process: the feature is cross-world and cross-shard, not
a second game database.

### 5.9 World cadence

`server/content/cadence.ts` holds the schedule: six-week windows, an epoch and one window per
world. `server/game/cadence.ts` seeds `world_windows` on first read, follows a changed content
window and answers the calendar. `travel()` calls `assertWorldOpen()` for a move into another
world, so a world before its window answers `403 world_closed` with its date; travel inside the
current world is untouched. `GET /api/cadence` serves the calendar, and three admin routes open a
world now, hold it for 1–720 hours or reset it to the schedule, each with an audit row. The map
shows a closed card's opening date and the **World calendar** panel.

## 6. Input validation

`server/validate.ts` is a small schema DSL with no runtime dependency:

```ts
const characterSchema = schema.object({
  name: schema.string({ min: 1, max: 64 }),
  alignment: schema.string({ min: 1, max: 32 }).optional(),
  attributes: schema.record(schema.number({ min: 0, max: 99 })).optional(),
});

const body = validateBody(characterSchema, ctx.body); // throws ValidationError (400)
```

Properties:

- No coercion: `"31"` is not `31`, and a number is never silently truncated.
- Every failing field is reported with its dotted path in one response.
- `OptionalWrapper` distinguishes "absent" from "present but invalid".
- Strings are trimmed unless `trim: false` (passwords).

Schema validation covers **shape only**. Business rules — name policy, allocation budget, world
gates, ownership, affordability — remain in the game modules so there is exactly one place each rule
can fail.

---

## 7. Database migrations

SQLite: `server/migrate.ts` + `migrations/*.sql`. Postgres: `server/migrate-postgres.ts` +
`migrations/postgres/*.sql`. Both use the same version, checksum, transactional and rollback rules;
the Postgres baseline `0010` is the final shape of SQLite `0001`–`0010`, and later numbered files
(`0011_live_events_and_player_ops.sql`, `0012_war_event_channel.sql`,
`0013_quest_gold_event_channel.sql`, `0014_beta_telemetry.sql`, `0015_cosmetics.sql`,
`0016_season_pass.sql`, `0017_pass_daily_cap.sql`, `0018_housing.sql`, `0019_cross_boss.sql`)
exist in both trees.

- File naming: `<version>_<name>.sql`, applied in ascending version order.
- Sections: `-- +migrate up` and `-- +migrate down`. A file with no markers is up-only and therefore
  refuses rollback with a clear error instead of pretending.
- Each migration runs inside `BEGIN IMMEDIATE`; a failure rolls back and aborts the boot.
- A SHA-256 checksum of each file is stored in `schema_migrations`. Editing an applied migration
  throws `Migration <v> changed after it was applied` — add a new file instead.
- **Legacy adoption:** a database that already contains domain tables but no `schema_migrations` is
  recorded as having applied `0001` without re-running it. Existing player rows are untouched.
- CLI: `npm run db:status | db:migrate | db:rollback | db:reset`. `db:reset` deletes the file and
  refuses unless `NODE_ENV` is not production or `--force` is passed.

Backups: for SQLite, `scripts/backup.mjs` uses `VACUUM INTO` (consistent while the server is
writing), verifies `PRAGMA integrity_check` on the copy before keeping it, reports row counts, and
prunes to `BACKUP_KEEP` snapshots. Restore: stop the server, replace `MULTIVERSE_DB` with a
snapshot, start the server (migrations run forward). For Postgres, use the provider snapshot/PITR
or `pg_dump`/`pg_basebackup`; the backup script refuses when `DATABASE_URL` is set so it cannot
silently snapshot the wrong store.

---

## 8. Seed data and environments

| Environment | Database | Seed |
|---|---|---|
| Development | `data/multiverse.db` (gitignored), or a local Postgres via `DATABASE_URL` | `npm run seed:dev` — demo account via the public API |
| Test | throwaway SQLite file created by `scripts/test.mjs`; `tests/postgres.test.ts` starts its own embedded PostgreSQL cluster; `tests/gateway.test.ts` starts the game, the gateway and a fake RESP2 Redis | none; each suite builds what it needs |
| Staging | separate `MULTIVERSE_DB` or Postgres database, `NODE_ENV=production` semantics | no seeding; content comes from data packs |
| Production | separate Postgres primary (and optional replica) | never seeded |

`scripts/seed.mjs` refuses to run with `NODE_ENV=production` unless `--force`, is idempotent, and
creates its demo character through the same endpoints a player uses — so the seed cannot produce a
state the game itself could not reach.

---

## 9. Health checks and operational monitoring

| Endpoint | Success | Failure |
|---|---|---|
| `GET /api/health` | `200 { ok: true, db: "ok", ready: true, … }` | `db: "error"`, `ready: false` |
| `GET /api/health/ready` | `200` when database, migrations and content are healthy | `503` with per-check detail |
| `GET /api/metrics` | `200` counters and resource usage | — |
| `GET /api/metrics/summary` | `200` player-facing totals | — |
| `GET /api/version` | `200` release identity | `source: dev` without a build manifest |
| `GET /metrics` | `200` Prometheus text with the bearer token | `404` when unset, `401` when wrong |
| `GET /api/status` | `200` public status report | `status: down` with a failing hard check |
| `GET /status` | `200` public HTML page, no script | — |

Readiness deliberately fails while a migration is pending, so a deployment cannot take traffic on a
half-upgraded schema. Content validity is re-checked on the readiness probe because broken content is
a service-level fault, not just a boot-time warning.

`server/monitoring.ts` owns the three views so they cannot disagree: `readinessReport()` (also used by
`/api/health/ready`), `statusReport()` and `prometheusText()`. The Prometheus body covers up/status,
requests by status, errors, sockets, memory, database size and rows, query totals and slow count,
pending migrations, content version and backup age. `/metrics` is hidden unless `METRICS_TOKEN` is
set (16+ characters) and then checks a bearer token in constant time. The status page is rendered on
the server, cached for ten seconds and shows counts and versions only; only database, migrations and
content can make it `down`, while a stale backup makes it `degraded`.

Backup freshness comes from `meta.last_backup_at`, written by `scripts/backup.mjs` after a verified
snapshot. `BACKUP_MAX_AGE_HOURS` (default 26) is the limit before the report degrades. A Postgres
deployment has no row, so the page reports "no backup recorded" rather than a false claim. Operator
procedures are in [PRODUCTION-RUNBOOK.md](PRODUCTION-RUNBOOK.md).

Shutdown: `SIGINT`/`SIGTERM` stop accepting connections, checkpoint the WAL, close the database and
exit; a 3-second watchdog forces exit if a connection refuses to drain. `unhandledRejection` and
`uncaughtException` are logged before shutdown rather than killing the process silently.

---

## 10. Scripts

| Script | Purpose |
|---|---|
| `scripts/dev.mjs` | Runs API and Vite together, prefixes output, stops both if either dies |
| `server/gateway.ts` (`npm run gateway`) | Owns `/ws` in `HUB_MODE=remote`; one world shard per process; drops a character's Redis channels on its last socket close |
| `scripts/test.mjs` | Runs `node:test` with an isolated `MULTIVERSE_DB`, propagates exit status |
| `scripts/db.mjs` | `status`, `migrate`, `rollback`, `reset` |
| `scripts/admin.mjs` | Out-of-band `list` / `grant` / `revoke` for the admin role |
| `scripts/seed.mjs` | Idempotent development demo account (production-guarded) |
| `scripts/backup.mjs` | Verified online snapshot with retention |
| `scripts/smoke.mjs` | Black-box end-to-end run against a live server |
| `scripts/load-gateway.mjs` (`npm run load:gateway`) | Gateway load test: seeds 200 accounts, opens and closes 200 sockets three times, then compares the gateway health counters, its heap and RSS and the Redis subscription counts with the baseline |
| `scripts/beta-report.mjs` (`npm run beta:report`) | Closed-beta report as text: onboarding funnel, balance sweep and daily active accounts (default 14 days, override with an argument) |
| `scripts/persist-probe.mjs` | Fingerprint of persisted rows, compared across a restart |
| `scripts/release.mjs` (`npm run release`) | Build the client, write `dist/release.json`, or `--verify <url>` a deployed target against it |
| `scripts/restore.mjs` (`npm run restore`) | Verify a SQLite snapshot, keep a pre-restore copy and replace the live database |
| `scripts/probe.mjs` (`npm run probe`) | Uptime check for a scheduler: readiness and identity, exit 1 on failure |

`npm run verify` (`typecheck` + `lint` + `test`) is the gate for every milestone.

---

## 11. Testing strategy

| Layer | Suite | What it proves |
|---|---|---|
| Unit | `tests/formulas.test.ts` | Damage, mitigation, scaling, XP curve, loot distribution |
| Content | `tests/content.test.ts` | Every reference resolves, gates are monotonic, no duplicate ids |
| Infrastructure | `tests/infra.test.ts` | Config validation, schema validation, error mapping, log redaction, migration up/down/adoption/checksum |
| Integration | `tests/api.test.ts` | Real HTTP + WebSocket: auth, creation, forged input rejection, combat, merchants, two live clients, restart persistence |
| Store | `tests/cosmetics.test.ts` | Catalog validity, server-priced purchase, ownership and audit, account-wide ownership, one per slot, no stat change, pass rewards not for sale |
| Pass | `tests/pass.test.ts` | Season windows, weighted ledger counted once, retention safety, tier thresholds, one claim per tier, free reward, account-wide progress, daily cap |
| Housing | `tests/housing.test.ts` | One purchase per character, type-sized slots and chest, owned and placed furniture, chest instance identity and limit, private visits, no stat change |
| Cross-server | `tests/crossboss.test.ts` | Catalog validity and unique doors, one instance at every rendezvous, damage from two worlds on one pool, first-world attribution, a join from each world, global payout and the shared respawn |
| World cadence | `tests/cadence.test.ts` | One window per world with consecutive six-week steps, every world open, a held world refusing entry while local travel works, the calendar and the next window, open now, hold and reset with their audit rows, and no stat change |

Principles: negative paths are mandatory for mutating endpoints; the API suite never mocks the
server; a bug fix lands with the test that would have caught it; no test is skipped to make a
milestone pass.

Not currently covered: browser-level end-to-end automation. Browser checks are manual and reported
as such. The socket path has a load gate (`npm run load:gateway`: 200 sockets, three waves, with
counter, heap and Redis subscription assertions), but it uses the in-process fake RESP2 Redis, not a
real Redis deployment.

---

## 12. Continuous integration and deploy

`.github/workflows/ci.yml` runs the local gate on every push and pull request: Node 24, `npm ci`,
`format:check`, `typecheck`, `lint`, `test`, `build`, then `npm run release -- --skip-build` and the
`dist` artifact. It was written against the same commands this repository runs locally; no runner was
available in the development environment, so it has not executed yet.

`Dockerfile` and `docker-compose.yml` are the reference deployment: multi-stage build, production
dependencies only, non-root user, `/data` volume, health check through `scripts/probe.mjs`, game plus
gateway plus Redis. They were not built here (no Docker daemon); the scripts they call are covered by
tests and a live drill.

The deploy gate is `npm run release -- --verify <url>`: it fails when the target serves a different
version, content version or commit. Migrations run at boot, and readiness refuses traffic while one
is pending. [PRODUCTION-RUNBOOK.md](PRODUCTION-RUNBOOK.md) is the step-by-step procedure.
