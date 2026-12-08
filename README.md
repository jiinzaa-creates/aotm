# Age of the Multiverse

A persistent, browser-based text MMORPG with graphics: eleven original worlds, server-authoritative
turn-based combat, progression, loot, quests, factions, a player market, world bosses and real
WebSocket multiplayer. The database is the only source of truth — the browser never decides damage,
loot, currency, experience or position.

**Status:** Milestones 1–22 are implemented and verified, from the playable core through parties,
guilds, the seasonal PvP arena and the faction war for territory. The full 50-milestone plan lives in
[docs/04-ROADMAP-AND-MVP.md](docs/04-ROADMAP-AND-MVP.md); the latest completion report is
[docs/MILESTONE-7-REPORT.md](docs/MILESTONE-7-REPORT.md).

## Requirements

- Node.js **24+** (native TypeScript execution and `node:sqlite`; no server build step)
- npm 10+ (the lockfile is authoritative)

## Quick start

```bash
npm ci
npm run dev          # API on http://127.0.0.1:8787, client on http://127.0.0.1:3000
```

Open <http://127.0.0.1:3000>, create an account and a character. The database is created and
migrated automatically at `data/multiverse.db` on first boot.

Want a ready-made demo login? With the server running:

```bash
npm run seed:dev     # creates demo_warden / multiverse-demo-1 (development only)
```

## Scripts

| Script                            | What it does                                                                |
| --------------------------------- | --------------------------------------------------------------------------- |
| `npm run dev`                     | Authoritative server + Vite client, single foreground process               |
| `npm run server`                  | API/WebSocket server only (`:8787`)                                         |
| `npm run web`                     | Vite client only (`:3000`, proxies `/api` and `/ws`)                        |
| `npm run build`                   | Production client bundle into `dist/`                                       |
| `npm start`                       | Production server: serves `dist/` and the API on one port                   |
| `npm run typecheck`               | `tsc --noEmit` across server, shared contracts, client and tests            |
| `npm run lint`                    | ESLint correctness rules                                                    |
| `npm run format` / `format:check` | Prettier write / verify                                                     |
| `npm test`                        | Unit, infrastructure and end-to-end HTTP/WS suites on a throwaway DB        |
| `npm run verify`                  | typecheck + lint + tests (the gate used for every milestone)                |
| `npm run db:status`               | Applied and pending migrations                                              |
| `npm run db:migrate`              | Apply pending migrations                                                    |
| `npm run db:rollback`             | Roll back the newest reversible migration                                   |
| `npm run db:reset`                | Delete and rebuild the local database (refuses in production)               |
| `npm run seed:dev`                | Idempotent development demo account and character                           |
| `npm run backup`                  | Verified online snapshot of the database, with retention                    |
| `npm run smoke`                   | End-to-end script against a running server (`node scripts/smoke.mjs <url>`) |

## Configuration

All runtime settings are read once in [`server/config.ts`](server/config.ts), validated, and fail
fast at boot with every problem listed. `.env.example` documents each variable; the essentials:

| Variable                                                | Default                        | Purpose                                                              |
| ------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------- |
| `PORT` / `HOST`                                         | `8787` / `0.0.0.0`             | Listen address                                                       |
| `NODE_ENV`                                              | `development`                  | `development` \| `test` \| `production`                              |
| `MULTIVERSE_DB`                                         | `./data/multiverse.db`         | SQLite file (WAL)                                                    |
| `MULTIVERSE_DIST`                                       | `./dist`                       | Static client served in production                                   |
| `ALLOWED_ORIGINS`                                       | —                              | Extra hostnames accepted as a same-origin POST target behind a proxy |
| `LOG_LEVEL`                                             | `debug` (`info` in production) | JSON log threshold                                                   |
| `MAX_BODY_BYTES`                                        | `131072`                       | Request body ceiling                                                 |
| `SESSION_TTL_HOURS`                                     | `336`                          | Sliding session lifetime                                             |
| `CHARACTER_LIMIT`                                       | `4`                            | Characters per account                                               |
| `RATE_LIMIT_USER` / `RATE_LIMIT_IP` / `RATE_LIMIT_AUTH` | `240` / `600` / `10`           | Requests per window                                                  |
| `VITE_ALLOWED_HOSTS`                                    | —                              | Dev-server hostnames (per machine, never committed)                  |

Preview/tunnel hostnames change per machine and are passed at launch, never hardcoded.

## Layout

```
server/            authoritative Node server (no build step)
  config.ts        validated environment configuration
  logger.ts        structured JSON logs, redaction, in-process metrics
  errors.ts        AppError/HttpError hierarchy and wire error shape
  validate.ts      request-body schema validator
  migrate.ts       migration runner (checksums, rollback, legacy adoption)
  db.ts            SQLite connection, statement cache, transactions
  http.ts          router, cookies, rate limits, CSRF guard, static files
  routes.ts        HTTP API surface
  auth.ts          accounts and sessions (scrypt, hashed session tokens)
  hub.ts           WebSocket presence, chat, private messages, party/friend events
  game/            gameplay services: combat, world, inventory, quests, loot, ...
  content/         data-driven content packs + boot-time integrity validation
migrations/        numbered SQL (forward + reversible down sections)
shared/            wire contracts imported by both server and client
web/               React 19 + Vite client (panels, screens, styles, art)
tests/             node:test suites (unit, infrastructure, real HTTP/WS end-to-end)
scripts/           dev runner, db CLI, seed, backup, test runner, smoke, probes
docs/              design, technical, schema, roadmap, QA, infrastructure, reports
```

## Database and migrations

Schema changes are numbered SQL files in `migrations/`. Each file has an `-- +migrate up` section
and, when reversible, a `-- +migrate down` section:

```
migrations/0001_initial.sql              baseline schema (accounts, characters, combat, economy)
migrations/0002_social_schema.sql        guilds, guild members, parties, party members, friendships
migrations/0003_mail_and_ledger.sql      mail and the append-only player transaction ledger
migrations/0004_world_and_progression.sql  world events, achievements, leaderboards
```

The social, mail, ledger, world and progression tables are described in
`docs/08-DATA-MODEL-SOCIAL-AND-WORLD.md`.

```bash
npm run db:status      # what is applied, what is pending
npm run db:migrate     # apply pending files in order
npm run db:rollback    # undo the newest reversible migration
```

Rules enforced by the runner: files are applied in version order inside a transaction; the checksum
of every applied file is recorded, so editing a shipped migration fails loudly instead of silently
diverging between environments; databases created before the runner existed are adopted in place
(`baseline_populated`) without losing rows. `schema_migrations` is the ledger.

Backups use `VACUUM INTO` on the live database, verify `PRAGMA integrity_check` on the copy, and
retain the newest `BACKUP_KEEP` snapshots (`npm run backup`).

## Health and monitoring

| Endpoint                   | Purpose                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /api/health`          | Liveness: process up, database reachable, migration summary, version                          |
| `GET /api/health/ready`    | Readiness: `200` only when database, migrations and content are all healthy (`503` otherwise) |
| `GET /api/metrics`         | Requests by status, errors, sockets opened/closed, memory, database size, migration state     |
| `GET /api/metrics/summary` | Player-facing counts (accounts, characters, online, listings)                                 |

Logs are one JSON object per line (`event`, `level`, `time` plus contextual fields) on stdout, or
stderr for warnings and errors. Values under keys such as `password`, `token`, `cookie`, `secret`
and `*_hash` are redacted before writing.

## Testing

```bash
npm test
```

- `tests/formulas.test.ts` — deterministic combat/economy math
- `tests/content.test.ts` — content integrity, gating and reachability
- `tests/infra.test.ts` — config validation, request validation, error boundary, log redaction, migrations
- `tests/api.test.ts` — boots a real server on a temporary database: registration, creation, forged
  input rejection, combat, merchants, two real WebSocket clients seeing each other, restart persistence
- `tests/social.test.ts` — parties and friend requests over HTTP with three real accounts: lifecycle,
  leader/addressee ownership, one-party and one-pair rules, non-enumerating responses, joinable-only
  listings, validation, restart persistence
- `tests/party-play.test.ts` — invites, a shared encounter and rolled loot: invitation privacy and
  expiry, one health pool for both fighters, both characters paid, drops only entering an inventory
  through an awarded roll, live combat and loot events, and a leaver or disband clearing the fight
- `tests/party-loot.test.ts` — the loot rules a kill cannot make deterministic: leader-takes, the
  round-robin rotation, a need beating a greed, outsider votes and the timed settlement
- `tests/guild.test.ts` — guilds over HTTP with four real accounts and a live socket: founding cost
  and uniqueness, invitation privacy and expiry, ranks and permissions, the vault in both
  directions, shared missions paying once, upgrades changing real limits, handover and disband
- `tests/arena.test.ts` — PvP over HTTP and sockets: defense snapshots, async bouts, live hidden
  actions, timers, ratings, seasonal payouts, anti-farming and restart persistence
- `tests/factionwar.test.ts` — faction wars over HTTP: war windows, supply, solo and shared party
  kill contribution, world-boss contribution, the contribution cap, settlement and territory, the
  XP and vendor effects, rank gates and restart persistence
- `tests/schema.test.ts` — migrations, constraints, cascades and rollback, including the invite,
  shared-fight, loot-roll, guild, arena and faction-war tables

The suites run through `scripts/test.mjs`, which points `MULTIVERSE_DB` at a throwaway file so unit
tests never touch your development database.

## Documentation

| Document                                                                         | Contents                                             |
| -------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [docs/01-MASTER-DESIGN.md](docs/01-MASTER-DESIGN.md)                             | Game design, worlds, systems, economy                |
| [docs/02-TECHNICAL-DESIGN.md](docs/02-TECHNICAL-DESIGN.md)                       | Architecture, security model, deployment             |
| [docs/03-DATABASE-AND-CONTENT-SCHEMA.md](docs/03-DATABASE-AND-CONTENT-SCHEMA.md) | Tables, constraints, content formats                 |
| [docs/04-ROADMAP-AND-MVP.md](docs/04-ROADMAP-AND-MVP.md)                         | Milestones, scope and sequencing                     |
| [docs/05-QA-AND-TRACEABILITY.md](docs/05-QA-AND-TRACEABILITY.md)                 | Test strategy, acceptance gates, traceability matrix |
| [docs/06-QA-SCRIPT.md](docs/06-QA-SCRIPT.md)                                     | Manual QA script                                     |
| [docs/07-DEVELOPMENT-INFRASTRUCTURE.md](docs/07-DEVELOPMENT-INFRASTRUCTURE.md)   | Environment, scripts, migrations, conventions        |
| [docs/08-DATA-MODEL-SOCIAL-AND-WORLD.md](docs/08-DATA-MODEL-SOCIAL-AND-WORLD.md) | Social, mail, ledger, world and progression tables   |
| [docs/MILESTONE-2-REPORT.md](docs/MILESTONE-2-REPORT.md)                         | Milestone 2 completion report                        |
| [docs/MILESTONE-3-REPORT.md](docs/MILESTONE-3-REPORT.md)                         | Milestone 3 completion report                        |
| [docs/MILESTONE-4-REPORT.md](docs/MILESTONE-4-REPORT.md)                         | Milestone 4 (parties & group play) report            |
| [docs/MILESTONE-5-REPORT.md](docs/MILESTONE-5-REPORT.md)                         | Milestone 5 (guilds) report                          |
| [docs/MILESTONE-6-REPORT.md](docs/MILESTONE-6-REPORT.md)                         | Milestone 6 (PvP arena) report                       |
| [docs/MILESTONE-7-REPORT.md](docs/MILESTONE-7-REPORT.md)                         | Milestone 7 (faction wars) report                    |

Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md).
