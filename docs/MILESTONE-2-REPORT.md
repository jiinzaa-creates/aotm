# MILESTONE 2 — Project Foundation and Development Infrastructure

## 1. Milestone status

**Complete.**

Every listed deliverable is implemented and exercised by an automated or reproducible check. The
one item that cannot be closed inside this repository — a hosted CI pipeline — is documented as a
recommendation with the exact job definition (section 4, limitations), not claimed as done.

---

## 2. Implementation

### 2.1 Systems and features

| Requirement | Delivered |
|---|---|
| Frontend foundation | React 19 + Vite 7 SPA retained and rebuilt; production bundle verified |
| Backend foundation | `node:http` router with typed routes, cookies, limits, static serving, graceful shutdown |
| Database connection and migrations | SQL moved out of inline code into `migrations/0001_initial.sql`; runner with version ordering, checksums, transactions, rollback and legacy adoption |
| Environment configuration | `server/config.ts`: single validated `Config`, 16 settings, boot fails with every problem listed |
| Shared type definitions | `shared/api.ts` imported by both server (`routes.ts`) and client (`web/src/api.ts`) |
| API structure | `RouteDef`/`Ctx` contracts; controllers validate shape, delegate rules to `game/*` |
| Error-handling framework | `AppError` hierarchy (`BadRequest`, `Unauthorized`, `Forbidden`, `NotFound`, `Conflict`, `RateLimit`, `Validation`), stable wire shape, 5xx message/stack never exposed |
| Logging framework | JSON-per-line logger, levels from config, child bindings, deep redaction of secrets, bounded stacks, in-process counters |
| Input validation | Dependency-free schema DSL (`string/int/number/boolean/enum/object/array/record`, optional/default) with full issue paths; applied to register, login and character creation |
| Configuration management | `.env.example`, documented precedence-free single source, non-fatal boot warnings |
| Development scripts | `dev.mjs` (both servers), `db.mjs` (status/migrate/rollback/reset), `seed.mjs`, `test.mjs`, `backup.mjs`, `smoke.mjs`, `persist-probe.mjs` |
| Production build scripts | `npm run build` → `dist/`; `npm start` serves `dist/` + API on one port with `Secure` cookies |
| Automated test infrastructure | 44 `node:test` assertions across 4 suites, isolated database, real server and sockets |
| Code formatting and linting | ESLint 9 flat config (0 problems), Prettier 3 (all files formatted, `format:check` passes), `.editorconfig` |
| Dependency management | `package-lock.json` authoritative, `engines.node >= 24`, `.nvmrc` |
| Git configuration and documentation | `.gitignore` (data, logs, backups, dist, env), `.gitattributes` (LF + binary), `README.md`, `CONTRIBUTING.md` |
| Modular folder structure | `server/{game,content}`, `web/src`, `shared`, `migrations`, `scripts`, `tests`, `docs` with boundary rules in `docs/07` |
| Health checks / monitoring | `GET /api/health`, `GET /api/health/ready` (503 on pending migrations or broken content), `GET /api/metrics`, `GET /api/metrics/summary` |
| Development seed data | `scripts/seed.mjs`: API-driven, idempotent, production-guarded, demo account only |
| Backups | `scripts/backup.mjs`: `VACUUM INTO`, integrity check before retention, prune to `BACKUP_KEEP` |

### 2.2 Files created

```
server/config.ts                     validated environment configuration
server/logger.ts                     structured logging, redaction, metrics
server/errors.ts                     error hierarchy + wire mapping
server/validate.ts                   request schema validator
server/migrate.ts                    migration runner
migrations/0001_initial.sql          baseline schema (up + down)
shared/api.ts                        wire contracts shared by server and client
scripts/db.mjs                       database CLI
scripts/test.mjs                     isolated test runner
scripts/seed.mjs                     development seed
scripts/backup.mjs                   verified snapshots
tests/infra.test.ts                  infrastructure suite (16 tests)
eslint.config.js                     flat lint config
.prettierrc.json / .prettierignore   formatting policy
.editorconfig / .nvmrc / .env.example / .gitattributes
README.md / CONTRIBUTING.md
docs/07-DEVELOPMENT-INFRASTRUCTURE.md
docs/MILESTONE-2-REPORT.md
```

### 2.3 Files modified

| File | Change |
|---|---|
| `server/db.ts` | Inline `CREATE TABLE` block replaced with `applyMigrations(..., { baselineIfPopulated: true })`; added `dbSizeBytes()` including WAL |
| `server/http.ts` | Uses config limits/body size, `AppError` mapping, structured request logging, response counters, `RateLimitError` |
| `server/index.ts` | Config-driven listen address, log level, boot warnings, unhandled-rejection/exception logging, shutdown watchdog |
| `server/routes.ts` | Health/ready/metrics endpoints; validated register/login/character bodies; `CHARACTER_LIMIT`; shared response types |
| `server/auth.ts` | Session lifetime from configuration instead of a hardcoded constant |
| `server/hub.ts` | Socket open/close counters |
| `web/src/api.ts` | Error body typed from `shared/api.ts` |
| `server/game/worldboss.ts`, `web/src/panels/Inventory.tsx` | Removed unused imports flagged by lint |
| `scripts/smoke.mjs` | Removed redundant boolean cast |
| `package.json` | 0.2.0, new scripts (`lint`, `lint:fix`, `format`, `format:check`, `verify`, `db:*`, `seed:dev`, `smoke`), `test` via isolated runner, eslint/typescript-eslint/prettier devDependencies |
| `tsconfig.json` | Includes `shared/` and `eslint.config.js` |
| `.gitignore` | `backups/`, `coverage/`, `.tmp/` |
| `docs/05-QA-AND-TRACEABILITY.md` | Milestone 2 traceability rows R44–R63 |

### 2.4 Database changes

- New ledger table `schema_migrations (version, name, checksum, applied_at)`.
- Baseline schema now defined in `migrations/0001_initial.sql` (identical tables, indexes, constraints
  and `meta.schema_version` as the Milestone 1 inline schema), with a complete `down` section.
- No gameplay table was altered, dropped or re-created. The existing development database was
  **adopted in place**: `db:status` reports `current: "0001", pending: [], upToDate: true` and its
  rows (6 users, 5 characters at backup time) are intact.

### 2.5 API changes

| Endpoint | Change |
|---|---|
| `GET /api/health` | Adds `ready`, `migrations {applied,pending,current}`; shape typed by `HealthResponse` |
| `GET /api/health/ready` | **New** — 200/503 with per-check detail (database, migrations, content) |
| `GET /api/metrics` | **New** — requests by status, errors, last error, sockets, memory, database bytes, rows, migrations, version |
| `POST /api/auth/register`, `/login`, `/api/characters` | Bodies validated by schema; failures return `400 { code: "invalid_input", details: { issues: [...] } }` |
| All errors | Uniform `{ error: { message, code, details?, requestId } }`; `requestId` echoed in `X-Request-Id` |

No successful response shape changed, so the client and all Milestone 1 flows work unchanged.

---

## 3. Verification

### 3.1 Commands run and results

| Command | Result |
|---|---|
| `npm ci` / `npm install` | exit 0, 103 packages added |
| `npm run typecheck` | **exit 0** |
| `npm run lint` | **exit 0**, 0 errors, 0 warnings |
| `npm run format:check` | **exit 0**, "All matched files use Prettier code style!" |
| `npm test` | **exit 0 — 44 tests, 44 pass, 0 fail** |
| `npm run build` | **exit 0** — 324.09 kB JS (95.98 kB gzip), 42.73 kB CSS (8.95 kB gzip) |
| `npm run db:status` | `current 0001`, `pending []`, `upToDate true` on the existing database |
| `npm run backup` | `integrity: "ok"`, 6 users, 5 characters, 196,608 bytes |
| `npm run seed:dev` | created `Demo Warden`, idempotent, prints demo credentials |
| `npm run dev` | API `:8787` + Vite `:3000` both listening on `0.0.0.0` |
| `node scripts/smoke.mjs http://127.0.0.1:8787` | **37 PASS, 0 FAIL**, "ALL CHECKS PASSED" |

### 3.2 Automated tests

| Suite | Tests | Covers |
|---|---|---|
| `tests/formulas.test.ts` | 8 | XP curve, mitigation bounds, elements, upgrades/sale value, rarity distribution, affix counts, unique ids, server-only generation |
| `tests/content.test.ts` | 9 | content validity, version, world graph size, hub consistency, monotonic power gates, uniqueness, location content, trainers/merchants, quest references |
| `tests/infra.test.ts` | 16 | config defaults/overrides/invalid, list parsing, validation accept/reject/nested/missing, error wire shape, 5xx redaction, log redaction, migrations up/down/idempotent/ordered/tamper-evident/adoption |
| `tests/api.test.ts` | 11 | health, unauthenticated refusal, HttpOnly session, creation, forged currency/items, forged combat damage, merchant pricing, **two real WebSocket clients**, restart persistence, logout |

Total: **44 tests, 44 passing, 0 failing, 0 skipped.**

### 3.3 Runtime evidence

- Fresh-database boot log: `database.migrations_applied {"versions":["0001"]}` then `server_ready`
  with `db:"ok"`.
- `GET /api/health` → `{"ok":true,"db":"ok","ready":true,...,"migrations":{"applied":1,"pending":0,"current":"0001"}}`.
- `GET /api/health/ready` → HTTP 200, all three checks `ok`.
- `GET /api/metrics` → `requests: 34, responses: {200: 28, 400: 4, 401: 2}, errors: 0`.
- Cross-origin `POST` with `Origin: https://evil.example` → **403**.
- Vite through the preview hostname → 200; proxied `/api/health` through Vite → 200.
- Test run log contains **zero** `baseline_adopted` entries: suites no longer open `data/multiverse.db`.

### 3.4 Security checks

- Passwords remain scrypt-hashed; session tokens remain SHA-256 at rest; cookie `HttpOnly`,
  `SameSite=Lax`, `Secure` in production.
- Log redaction proven by test for `password`, `pass_hash`, `token`, `cookie`, `apiKey` at any depth.
- Internal errors return a generic message; details only for 4xx `AppError`s.
- Request body ceiling now configurable and enforced (413); rate limits configurable per user/IP/auth.
- CSRF origin check retained and re-verified after the proxy fix.

---

## 4. Results

- **Exact test counts:** 44 total; 44 passing; 0 failing; 0 skipped.
- **Smoke checks:** 37 passing; 0 failing.
- **Known issues / limitations:**
  - No CI pipeline is committed (no runner available in this environment). The exact job is
    documented in `docs/07`, §12, and `npm run verify` already returns non-zero on any failure.
  - Metrics are per process. Multi-node aggregation is deferred to the scaling milestone.
  - Browser-level end-to-end automation and load testing are not implemented; the UI was not
    clicked through in this milestone (the panel shows the running client).
  - Rollback of `0001` drops all tables by design; it is a local/test facility, not a production
    downgrade path. A production mistake is recovered from `scripts/backup.mjs` snapshots.
  - `npm ci` warns that `esbuild` has an unapproved postinstall script under this environment's
    `allowScripts` policy; the existing Vite build works, so it was not approved or changed.
- **Remaining requirements:** none from the Milestone 2 list. Milestone 3 (normalized schema for
  guilds/parties/friends/mail/achievements/leaderboards/transactions) is the next dependency.

---

## 5. Repository

- **Commit hash:** `23fc614` (`Import cloud project files`) — no new commit was made; the milestone
  work is uncommitted by request convention.
- **Working tree:** 20 untracked entries (`.gitignore`, `README.md`, `CONTRIBUTING.md`, `docs/`,
  `server/`, `shared/`, `migrations/`, `scripts/`, `tests/`, `web/`, `package.json`,
  `package-lock.json`, `tsconfig.json`, tooling configs, `artifacts/`). No tracked file was deleted.
- **Documentation updated:** `README.md`, `CONTRIBUTING.md`, `docs/07-DEVELOPMENT-INFRASTRUCTURE.md`,
  `docs/05-QA-AND-TRACEABILITY.md` (R44–R63), this report.

---

## 6. Next milestone

**Milestone 3 — Database schema and persistent data layer.**

Dependencies satisfied: migration runner, checksums, rollback, referential-integrity pragma
(`foreign_keys = ON`), transactions (`tx()`), constraint tests.

Remaining prerequisites for Milestone 3:

1. Add the social/economy tables named in the milestone but not present at MVP: `guilds`,
   `guild_members`, `parties`, `party_members`, `friends`, `messages`, `player_transactions`,
   `world_events`, `achievements`, `leaderboards` — as new numbered migrations, each with a `down`
   section.
2. Add ownership/authorization columns and indexes for the queries those systems will run
   (`guild_id`, `party_id`, `recipient_id`, `occurred_at`).
3. Extend `tests/infra.test.ts` with constraint coverage: foreign-key deletion cascades, uniqueness
   under concurrency, CHECK violations, and a rollback test for every new migration.

Recommended action: start Milestone 3 by extending `migrations/` and the migration tests; no
application code needs to change to add those tables.
