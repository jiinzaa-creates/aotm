# AGE OF THE MULTIVERSE — Development Infrastructure

Milestone 2 deliverable. Describes how the application is configured, built, migrated, observed,
tested and extended. It documents what the repository actually does; where a capability is absent it
says so.

---

## 1. Runtime and toolchain

| Concern | Decision | Notes |
|---|---|---|
| Runtime | Node.js 24+ | Native TypeScript type-stripping: the server runs `.ts` directly, no build step |
| Database | `node:sqlite` (`DatabaseSync`) | WAL, `foreign_keys=ON`, `synchronous=NORMAL`, `busy_timeout=5000` |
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
| `MULTIVERSE_DB` | `./data/multiverse.db` | string | `server/db.ts`, CLI scripts |
| `MULTIVERSE_DIST` | `./dist` | string | static serving |
| `ALLOWED_ORIGINS` | *(none)* | hostname[:port] list | CSRF origin check |
| `LOG_LEVEL` | `debug` (`info` in production) | `debug`\|`info`\|`warn`\|`error` | logger |
| `MAX_BODY_BYTES` | `131072` | integer 1024–8 MiB | body reader |
| `SESSION_TTL_HOURS` | `336` | integer 1–8760 | session creation/refresh |
| `CHARACTER_LIMIT` | `4` | integer 1–24 | character creation |
| `RATE_LIMIT_USER` | `240` | integer per 60 s | authenticated requests |
| `RATE_LIMIT_IP` | `600` | integer per 60 s | all requests |
| `RATE_LIMIT_AUTH` | `10` | integer per 10 min | register/login attempts |
| `VITE_ALLOWED_HOSTS` | *(none)* | hostname list | Vite dev server only |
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
  migrate.ts  migration runner (checksums, rollback, adoption)
  db.ts       connection, statement cache, transactions, health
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

---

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

`server/migrate.ts` + `migrations/*.sql`.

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

Backups: `scripts/backup.mjs` uses `VACUUM INTO` (consistent while the server is writing), verifies
`PRAGMA integrity_check` on the copy before keeping it, reports row counts, and prunes to
`BACKUP_KEEP` snapshots. Restore procedure: stop the server, replace `MULTIVERSE_DB` with a snapshot,
start the server (migrations run forward).

---

## 8. Seed data and environments

| Environment | Database | Seed |
|---|---|---|
| Development | `data/multiverse.db` (gitignored) | `npm run seed:dev` — demo account via the public API |
| Test | throwaway file created by `scripts/test.mjs`; `tests/api.test.ts` also creates its own temp DB | none; each suite builds what it needs |
| Staging | separate `MULTIVERSE_DB`, `NODE_ENV=production` semantics | no seeding; content comes from data packs |
| Production | separate `MULTIVERSE_DB` | never seeded |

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

Readiness deliberately fails while a migration is pending, so a deployment cannot take traffic on a
half-upgraded schema. Content validity is re-checked on the readiness probe because broken content is
a service-level fault, not just a boot-time warning.

Shutdown: `SIGINT`/`SIGTERM` stop accepting connections, checkpoint the WAL, close the database and
exit; a 3-second watchdog forces exit if a connection refuses to drain. `unhandledRejection` and
`uncaughtException` are logged before shutdown rather than killing the process silently.

---

## 10. Scripts

| Script | Purpose |
|---|---|
| `scripts/dev.mjs` | Runs API and Vite together, prefixes output, stops both if either dies |
| `scripts/test.mjs` | Runs `node:test` with an isolated `MULTIVERSE_DB`, propagates exit status |
| `scripts/db.mjs` | `status`, `migrate`, `rollback`, `reset` |
| `scripts/seed.mjs` | Idempotent development demo account (production-guarded) |
| `scripts/backup.mjs` | Verified online snapshot with retention |
| `scripts/smoke.mjs` | Black-box end-to-end run against a live server |
| `scripts/persist-probe.mjs` | Fingerprint of persisted rows, compared across a restart |

`npm run verify` (`typecheck` + `lint` + `test`) is the gate for every milestone.

---

## 11. Testing strategy

| Layer | Suite | What it proves |
|---|---|---|
| Unit | `tests/formulas.test.ts` | Damage, mitigation, scaling, XP curve, loot distribution |
| Content | `tests/content.test.ts` | Every reference resolves, gates are monotonic, no duplicate ids |
| Infrastructure | `tests/infra.test.ts` | Config validation, schema validation, error mapping, log redaction, migration up/down/adoption/checksum |
| Integration | `tests/api.test.ts` | Real HTTP + WebSocket: auth, creation, forged input rejection, combat, merchants, two live clients, restart persistence |

Principles: negative paths are mandatory for mutating endpoints; the API suite never mocks the
server; a bug fix lands with the test that would have caught it; no test is skipped to make a
milestone pass.

Not currently covered: browser-level end-to-end automation and multi-process load testing. These
arrive with the QA and performance milestones; until then, browser checks are manual and are
reported as such.

---

## 12. Continuous integration recommendation

The repository is CI-ready but no pipeline is committed yet. A minimal job would be:

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 24, cache: npm }
- run: npm ci
- run: npm run verify
- run: npm run build
- run: npm run format:check
```

`npm run verify` already fails on type errors, lint errors and any failing test, and the test runner
propagates the child exit code.
