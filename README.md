# Age of the Multiverse

A persistent, browser-based text MMORPG with graphics: eleven original worlds, server-authoritative
turn-based combat, progression, loot, quests, factions, a player market, world bosses and real
WebSocket multiplayer. The database is the only source of truth — the browser never decides damage,
loot, currency, experience or position.

**Release path:** one free Render web service runs the game server and serves the client from the same
origin. [render.yaml](render.yaml) describes it and [RENDER_RELEASE.md](RENDER_RELEASE.md) has the
steps, which need one value only the owner can supply. Nothing is deployed yet, so the older page at
<https://jiinzaa-creates.github.io/aotm/> loads and then reports `Request failed (404)`.

**Other hosts:** the same build can be published alone to Firebase Hosting ([firebase.json](firebase.json),
[FIREBASE_HOSTING_SETUP.md](FIREBASE_HOSTING_SETUP.md)), and Cloudflare Containers can run the server
([wrangler.jsonc](wrangler.jsonc), `BACKEND_HOSTING_PLAN.md`). Both are idle: the first needs three
values, the second needs a paid plan.

**Status:** Milestones 1–25 are implemented and verified, from the playable core through parties,
guilds, the seasonal PvP arena, the faction war for territory, four-player raids, the operator
content studio, the operator player manager and live events, and the Postgres repository swap with a
pooled primary and read replicas. The full
50-milestone plan lives in
[docs/04-ROADMAP-AND-MVP.md](docs/04-ROADMAP-AND-MVP.md); the latest completion report is
[docs/MILESTONE-10-REPORT.md](docs/MILESTONE-10-REPORT.md).

## Requirements

- Node.js **24+** (native TypeScript execution; no server build step)
- npm 10+ (the lockfile is authoritative)
- Postgres **14+** for production (optional for local development; SQLite is the default)

## Quick start

```bash
npm ci
npm run dev          # API on http://127.0.0.1:8787, client on http://127.0.0.1:3000
```

Open <http://127.0.0.1:3000>, create an account and a character. The SQLite database is created and
migrated automatically at `data/multiverse.db` on first boot.

To run against Postgres, create the database and set the primary (and optionally a replica):

```bash
createdb age_of_the_multiverse
DATABASE_URL=postgres://app:password@127.0.0.1:5432/age_of_the_multiverse npm run dev
```

`DATABASE_URL` replaces SQLite for every game service. The baseline is applied automatically on
first boot. This is an empty new store: there is no automatic copy of existing SQLite rows, so a
cutover needs a one-off export/import. `DATABASE_REPLICA_URL` is optional; public leaderboard and
arena-ladder reads use it, while writes and personal reads stay on the primary.

Want a ready-made demo login? With the server running:

```bash
npm run seed:dev     # creates demo_warden / multiverse-demo-1 (development only)
```

## Scripts

| Script                                | What it does                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run dev`                         | Authoritative server + Vite client, single foreground process                                                                                                                                                                                                                                                                                                                              |
| `npm run server`                      | API/WebSocket server only (`:8787`)                                                                                                                                                                                                                                                                                                                                                        |
| `npm run gateway`                     | WebSocket gateway process for `HUB_MODE=remote` (`GATEWAY_PORT`, default 8788)                                                                                                                                                                                                                                                                                                             |
| `npm run web`                         | Vite client only (`:3000`, proxies `/api` and `/ws`)                                                                                                                                                                                                                                                                                                                                       |
| `npm run build`                       | Production client bundle into `dist/`                                                                                                                                                                                                                                                                                                                                                      |
| `npm start`                           | Production server: serves `dist/` and the API on one port                                                                                                                                                                                                                                                                                                                                  |
| `npm run typecheck`                   | `tsc --noEmit` across server, shared contracts, client and tests                                                                                                                                                                                                                                                                                                                           |
| `npm run lint`                        | ESLint correctness rules                                                                                                                                                                                                                                                                                                                                                                   |
| `npm run format` / `format:check`     | Prettier write / verify                                                                                                                                                                                                                                                                                                                                                                    |
| `npm test`                            | SQLite unit/integration suites + a real embedded-Postgres suite                                                                                                                                                                                                                                                                                                                            |
| `npm run test:postgres`               | SQL translation and real-Postgres integration only                                                                                                                                                                                                                                                                                                                                         |
| `npm run verify`                      | typecheck + lint + tests + the balance band at seed 1 and seed 7 (the gate used for every milestone, and what CI runs)                                                                                                                                                                                                                                                                     |
| `npm run db:status`                   | Applied and pending migrations (SQLite or Postgres)                                                                                                                                                                                                                                                                                                                                        |
| `npm run db:migrate`                  | Apply pending migrations                                                                                                                                                                                                                                                                                                                                                                   |
| `npm run db:rollback`                 | Roll back the newest reversible migration                                                                                                                                                                                                                                                                                                                                                  |
| `npm run db:reset`                    | Rebuild the local database (refuses in production)                                                                                                                                                                                                                                                                                                                                         |
| `npm run admin -- list`               | List accounts and their roles; `grant`/`revoke <username>` changes admin                                                                                                                                                                                                                                                                                                                   |
| `npm run seed:dev`                    | Idempotent development demo account and character                                                                                                                                                                                                                                                                                                                                          |
| `npm run backup`                      | Verified online snapshot of the database, with retention                                                                                                                                                                                                                                                                                                                                   |
| `npm run smoke`                       | End-to-end script against a running server (`node scripts/smoke.mjs <url>`)                                                                                                                                                                                                                                                                                                                |
| `npm run balance -- <boss>`           | Fight a boss with band-level characters and report rounds, damage taken and last-phase reach                                                                                                                                                                                                                                                                                               |
| `npm run balance:band`                | Fight every boss up to level 50 at its own level, the two raids with a party of four and the six shared bosses by damage share; prints one line each and **exits 1 when any boss sits outside its band**; each raid also prints an unprepared party (common kit, no draughts) so the sweep shows where it stops; the dice are seeded (`--seed <n>`, default 1), so a sweep replays exactly |
| `npm run balance:seeds`               | The same sweep at seed 1 and seed 7, so an edge cannot hide behind one sample                                                                                                                                                                                                                                                                                                              |
| `npm run load:gateway`                | Gateway load test: 200 sockets open and close; checks the health counters, the Redis subscriptions and memory against baseline                                                                                                                                                                                                                                                             |
| `npm run beta:report`                 | Closed-beta report as text: onboarding funnel, balance sweep and daily active accounts (default 14 days)                                                                                                                                                                                                                                                                                   |
| `npm run release`                     | Build the client, write `dist/release.json`; `--verify <url>` checks a deployed target against it                                                                                                                                                                                                                                                                                          |
| `npm run restore -- <snapshot>`       | Verify a SQLite snapshot, keep a pre-restore copy and replace the live database                                                                                                                                                                                                                                                                                                            |
| `npm run cloudflare:check`            | Bundle the Cloudflare Worker and resolve its container without Docker, an account or a paid plan                                                                                                                                                                                                                                                                                           |
| `npm run deploy:cloudflare`           | Build the container image and publish the Worker (needs Cloudflare credentials and Workers Paid)                                                                                                                                                                                                                                                                                           |
| `node scripts/verify-pages.mjs <url>` | Check a published GitHub Pages build: the page, every asset it names, `404.html` and `release.json`; exit 1 on a missing file                                                                                                                                                                                                                                                              |
| `npm run probe -- <url>`              | Uptime probe for schedulers: readiness and identity, exit 1 on failure                                                                                                                                                                                                                                                                                                                     |

## Configuration

All runtime settings are read once in [`server/config.ts`](server/config.ts), validated, and fail
fast at boot with every problem listed. `.env.example` documents each variable; the essentials:

| Variable                                                | Default                        | Purpose                                                                    |
| ------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| `PORT` / `HOST`                                         | `8787` / `0.0.0.0`             | Listen address                                                             |
| `NODE_ENV`                                              | `development`                  | `development` \| `test` \| `production`                                    |
| `MULTIVERSE_DB`                                         | `./data/multiverse.db`         | SQLite file when `DATABASE_URL` is unset                                   |
| `DATABASE_URL`                                          | —                              | Postgres primary; replaces SQLite                                          |
| `DATABASE_REPLICA_URL`                                  | —                              | Optional read replica for public snapshots                                 |
| `DATABASE_POOL_MAX`                                     | `10`                           | Maximum connections per pool                                               |
| `DATABASE_STATEMENT_TIMEOUT_MS`                         | `10000`                        | Server-side statement timeout                                              |
| `SLOW_QUERY_MS`                                         | `100`                          | Statements at or above this are counted and logged as slow                 |
| `TELEMETRY_RETENTION_DAYS`                              | `90`                           | Beta telemetry rows older than this are pruned twice a day                 |
| `METRICS_TOKEN`                                         | —                              | Bearer token for `/metrics` (16+ chars); the endpoint is hidden when unset |
| `BACKUP_MAX_AGE_HOURS`                                  | `26`                           | A backup older than this makes the status page report `degraded`           |
| `HUB_MODE`                                              | `embedded`                     | `remote` moves live sockets to the gateway process                         |
| `REDIS_URL`                                             | —                              | Redis fan-out bus (`redis://` or `rediss://`); required for `remote`       |
| `INTERNAL_TOKEN`                                        | —                              | Shared secret for gateway → game calls; required for `remote`              |
| `GATEWAY_PORT`                                          | `8788`                         | Gateway listen port                                                        |
| `GATEWAY_SHARDS` / `GATEWAY_SHARD`                      | `1` / `0`                      | World shards in total / the shard this gateway serves                      |
| `GAME_HTTP_URL`                                         | `http://127.0.0.1:8787`        | Game API the gateway calls back into                                       |
| `MULTIVERSE_DIST`                                       | `./dist`                       | Static client served in production                                         |
| `ALLOWED_ORIGINS`                                       | —                              | Extra hostnames accepted as a same-origin POST target behind a proxy       |
| `LOG_LEVEL`                                             | `debug` (`info` in production) | JSON log threshold                                                         |
| `MAX_BODY_BYTES`                                        | `131072`                       | Request body ceiling                                                       |
| `SESSION_TTL_HOURS`                                     | `336`                          | Sliding session lifetime                                                   |
| `CHARACTER_LIMIT`                                       | `4`                            | Characters per account                                                     |
| `RATE_LIMIT_USER` / `RATE_LIMIT_IP` / `RATE_LIMIT_AUTH` | `240` / `600` / `10`           | Requests per window                                                        |
| `VITE_ALLOWED_HOSTS`                                    | —                              | Dev-server hostnames; also fills `ALLOWED_ORIGINS` for `npm run dev`       |

Preview/tunnel hostnames change per machine and are passed at launch, never hardcoded.

## Layout

```
server/            authoritative Node server (no build step)
  config.ts        validated environment configuration
  logger.ts        structured JSON logs, redaction, in-process metrics
  errors.ts        AppError/HttpError hierarchy and wire error shape
  validate.ts      request-body schema validator
  db.ts            repository facade: SQLite or Postgres, transactions, audit
  pg.ts            synchronous Postgres repository over a worker-owned pool
  pg-worker.mjs    primary and replica pg pools, transaction pinning
  migrate.ts       SQLite migration runner (checksums, rollback, adoption)
  migrate-postgres.ts  Postgres migration runner
  http.ts          router, cookies, rate limits, CSRF guard, static files
  routes.ts        HTTP API surface
  auth.ts          accounts and sessions (scrypt, hashed session tokens)
  hub.ts           WebSocket presence, chat, private messages, party/friend events
  game/            gameplay services: combat, world, inventory, quests, loot, ...
  content/         data-driven content packs + boot-time integrity validation
migrations/        numbered SQLite migrations (forward + reversible down sections)
  postgres/        Postgres baseline and future numbered migrations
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
migrations/0005_party_group_play.sql      party invitations, shared encounters and loot rolls
migrations/0006_guilds.sql                guild invitations, vault, missions and upgrades
migrations/0007_pvp_arena.sql             ratings, matches, defense teams and payouts
migrations/0008_faction_war.sql           war windows, territory, contribution and ledger
migrations/0009_raids.sql                 raid mechanics state and weekly lockouts
migrations/0010_content_management.sql   account roles and the live content-tuning overlay
migrations/0011_live_events_and_player_ops.sql  account bans and the operator live-event schedule
migrations/0012_war_event_channel.sql    the faction war-contribution event channel
migrations/0013_quest_gold_event_channel.sql  the quest-gold event channel
migrations/0014_beta_telemetry.sql       append-only beta telemetry for the funnel and balance sweep
```

The social, mail, ledger, world and progression tables are described in
`docs/08-DATA-MODEL-SOCIAL-AND-WORLD.md`.

When `DATABASE_URL` is set, the same repository contract runs on Postgres. The Postgres schema is
`migrations/postgres/0010_baseline.sql`, the final shape of SQLite migrations `0001`–`0010`,
recorded as version `0010` so health and readiness report the same generation on either backend.
Later changes are numbered files in both trees (`0011_live_events_and_player_ops.sql`,
`0012_war_event_channel.sql`, `0013_quest_gold_event_channel.sql` and `0014_beta_telemetry.sql` in
each), and health reports the newest generation (`0014`). The Postgres
runner uses its own ledger, checksums and transactional up/down sections:

```bash
npm run db:status      # what is applied, what is pending
npm run db:migrate     # apply pending files in order
npm run db:rollback    # undo the newest reversible migration
```

Rules enforced by the runner: files are applied in version order inside a transaction; the checksum
of every applied file is recorded, so editing a shipped migration fails loudly instead of silently
diverging between environments; databases created before the runner existed are adopted in place
(`baseline_populated`) without losing rows. `schema_migrations` is the ledger.

SQLite backups use `VACUUM INTO` on the live database, verify `PRAGMA integrity_check` on the copy,
and retain the newest `BACKUP_KEEP` snapshots (`npm run backup`). Postgres backups are left to the
provider or to `pg_dump`/`pg_basebackup`: `scripts/backup.mjs` refuses to imply it can snapshot a
remote primary safely.

## Content management

Admin access is granted out-of-band, never through HTTP:

```bash
npm run admin -- grant <username>
npm run admin -- list
npm run admin -- revoke <username>
```

The admin-only **Admin** panel lists enemies and bosses, item templates, abilities and raid tuning.
Its numeric fields are validated against per-field ranges on the server, applied to the live content
objects immediately, persisted in `content_tuning`, and recorded in `audit_log` with before/after
values. **Reset to authored** removes every override on one entry. Structural fields (names, lore,
abilities used by an enemy, loot tables) remain code-reviewed TypeScript; the studio tunes balance
numbers, not pack structure. It cannot create or retire a whole content entity. A restart reapplies
overrides before boot-time content validation.

The **Players** tab is the operator side of account support. It searches by account or character name,
shows each character's level, experience, gold, power and location, and can grant or remove gold,
grant exact experience, deliver a server-generated item at a chosen rarity, promote or demote an
admin (never the last one), force a sign-out, and ban or unban an account. A ban is account-wide:
it refuses sign-in, ends every session and closes live sockets. Every action is audited with the
acting character, and the tab shows that activity feed. Removal of an account or character stays a
deliberate database operation — no admin button can do it.

The same tab carries a **Customize sheet** editor: rename the character, change race, origin,
background, alignment, the three fate rolls and potential, set level and XP, every attribute, skill
and attribute points, prestige, professions, titles and faction standing, and teach or forget any
ability at a chosen mastery. The editor renders catalogs the server returns, re-validates everything
on write, recomputes derived stats and records the change as one audited transaction.

The **Events** tab runs timed reward events: an experience, combat-gold, drop-chance or faction
war-contribution multiplier, scoped to every world or one world, started now or scheduled, ending by
the clock or early. Active
events appear in every player's header with the multiplier and time left, and are announced in chat.
A restart reseeds the schedule from the database, so an event outlives a deploy. See
[docs/OPERATOR-TOOLS.md](docs/OPERATOR-TOOLS.md) for the semantics and the ideas deliberately left
out of this pass.

## Health and monitoring

| Endpoint                   | Purpose                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /api/health`          | Liveness: process up, database reachable, migration summary, version                              |
| `GET /api/health/ready`    | Readiness: `200` only when database, migrations and content are all healthy (`503` otherwise)     |
| `GET /api/metrics`         | Requests by status, errors, sockets, memory, query profile and slow queries, database, migrations |
| `GET /api/metrics/summary` | Player-facing counts (accounts, characters, online, listings)                                     |
| `GET /api/version`         | Release identity: version, content version, commit, build time and `source`                       |
| `GET /metrics`             | Prometheus text; needs `Authorization: Bearer $METRICS_TOKEN`, hidden when the token is unset     |
| `GET /api/status`          | Public status report: checks, uptime, online, version, last backup                                |
| `GET /status`              | Public HTML status page, no script, refreshes every 60 seconds                                    |
| `GET /api/admin/alerts`    | Admin: audit-log anomaly rules and current firing alerts (`?window=` 5–1440 minutes)              |

## Cosmetics store

`GET /api/cosmetics` returns the catalog with `owned` and `equipped` flags, the gold balance and the
four slots. `POST /api/cosmetics/buy` spends the catalog price, `POST /api/cosmetics/equip` and
`POST /api/cosmetics/unequip` change one character's look. Ownership is per account; equipping is
per character, one item per slot. A cosmetic never changes a stat, and real-money purchase is not
included: no payment provider is configured.

## Season pass

`GET /api/pass` returns the current 28-day season, the account's points and the six reward tiers
with `reached` and `claimed` flags. `POST /api/pass/claim` claims a reached tier once and grants
its cosmetic to the account for free. Points come from the fights, quests, levels and new worlds
already recorded as beta telemetry, counted once per row, only inside the season, and at most 400
points per UTC day. A pass reward cannot be bought: the store answers `not_for_sale`.

## Housing

`GET /api/house` returns the house types, the character's house, its placed furniture, the
furniture shop and the chest. `POST /api/house/buy` buys one house; `/furniture/buy`,
`/furniture/place` and `/furniture/remove` decorate it; `/storage/deposit` and
`/storage/withdraw` move whole item instances in and out of the chest. `POST /api/house/name` lets
the owner name the house (1–40 characters). `GET /api/house/visit/:name` shows another character's
room, its name and chest size, never the contents, plus the guestbook. `POST
/api/house/visit/:name/guestbook` leaves one 1–160 character note per visitor; a new note replaces
the old one, and the owner sees the newest 25 with a total. A house costs gold once, changes no stat
and pays no rent.

## Cross-server bosses

`GET /api/crossboss` returns three bosses, each reachable at two or three doors in different
worlds, with one shared health pool, per-world damage, the top fighters and the reader's own
damage. `POST /api/combat/worldboss` at a door joins the same instance as every other world. A kill
pays every contributor and restarts one shared respawn timer. The game state is one authoritative
process: this is cross-world and cross-shard play, not a second game database.

## World cadence

`GET /api/cadence` returns one window per world, six weeks apart from a content epoch, with each
window's date, state and the next window on the grid. A world whose window has not arrived refuses
travel from another world (`403 world_closed`) and says the date; travel inside that world keeps
working. The map shows a closed card's opening date and a **World calendar** panel. The newest
world, **The Glass Coast**, opens on 23 Dec 2026 and refuses entry until then. An admin can open a
world now, hold it for 1–720 hours or reset it to the schedule with `POST
/api/admin/worlds/:worldId/open`, `/hold` and `/reset`, each audited.

Logs are one JSON object per line (`event`, `level`, `time` plus contextual fields) on stdout, or
stderr for warnings and errors. Values under keys such as `password`, `token`, `cookie`, `secret`
and `*_hash` are redacted before writing.

## Release rehearsal

`npm run rehearse` runs the production path on one machine: it builds the client and
`dist/release.json`, starts the server in production mode on a temporary database and port, checks
`/healthz`, `/status`, `/api/status` and `/metrics`, runs `scripts/smoke.mjs`, then backs the database
up, restores it and confirms the migration set. It prints one line per check, removes its temporary
files and exits non-zero on a failure. It is a rehearsal, not a deploy: a public deploy still needs a
host, a domain, TLS and the provider secrets. See `docs/PRODUCTION-RUNBOOK.md`.

## Testing

```bash
npm test
```

- `tests/formulas.test.ts` — deterministic combat/economy math
- `tests/content.test.ts` — content integrity, gating and reachability
- `tests/infra.test.ts` — config validation (including Postgres URLs, replica pairing and pool
  bounds), request validation, error boundary, log redaction, migrations
- `tests/sql.test.ts` — the SQLite-to-Postgres translator: placeholder numbering, quoted and
  commented question marks, `INSERT OR IGNORE` and scalar `MAX`/`MIN`
- `tests/postgres.test.ts` — a real embedded PostgreSQL 19 cluster: baseline schema, constraints,
  triggers, registration and character creation, admin tuning through a real encounter, mixed-patch
  rollback, replica-routed leaderboard reads, restart persistence and the migration CLI
  status/rollback/reapply cycle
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
- `tests/raid.test.ts` — four-player raids over HTTP: exact party and readiness gates, a shared boss
  pool, health-threshold mechanics hitting every raider, loot rolls, weekly lockouts for every
  participant, refusal on a cleared raid and lockout persistence across a restart
- `tests/admin.test.ts` — content management over HTTP: player refusal and CLI-granted admin access,
  per-field validation, a mixed invalid patch writing nothing, a real encounter using the tuned
  health, live codex and raid views, the before/after audit trail, reset and restart persistence
- `tests/admin-cli.test.ts` — the real admin CLI on a throwaway database: list, grant, idempotent
  grant, last-admin refusal, revoke and role-grant/revoke audit rows
- `tests/gateway.test.ts` — the M26 gateway end to end against a real game process, a real gateway
  process and a fake RESP2 Redis: hello, presence in state, chat, PMs, an operator broadcast, a
  wrong-shard refusal (4003), refusal of `/ws` on the game port and an operator kick (4002)
- `tests/admin-ops.test.ts` — the operator player manager and live events over HTTP: account search
  and detail, exact gold/XP/item grants, inventory and rarity checks, a full character-sheet rewrite
  (race, fate, level, attributes, points, professions, titles, faction) with unknown and out-of-range
  values refused, teaching/resetting/forgetting an art, role changes with the last-admin guard,
  sign-out, permanent and timed bans that end sessions, event validation, world scoping, a real kill
  with doubled XP and gold, a quest turn-in that ignores a live combat-gold event and doubles only
  under a quest event, early end, audit feed, restart persistence and the deterministic
  drop-chance multiplier
- `tests/cosmetics.test.ts` — the store on a throwaway database: catalog validity, a purchase that
  deducts the catalog price and writes ownership and audit, a second purchase and an unaffordable one
  refused, an equip refused without ownership, one cosmetic per slot, account-wide ownership with a
  per-character look, derived stats unchanged by a full set, and a pass reward refused by the store
- `tests/pass.test.ts` — the season pass on a throwaway database: fixed 28-day windows, tier
  thresholds, telemetry points counted once and only in the window, the ledger surviving retention,
  the daily cap, a locked claim refused, a reached tier claimed once for a free cosmetic, and
  account-wide progress
- `tests/housing.test.ts` — housing on a throwaway database: one purchase at the catalog price,
  type-sized slots and chest, furniture bought, placed and removed, the chest returning the same
  instance up to its limit, a stranger refused, a read-only visit and no stat change, an owner
  rename with a cleaned and bounded name, and a guestbook with one note per visitor, a replacement,
  the owner's own book refused and an audit row
- `tests/crossboss.test.ts` — cross-server bosses on a throwaway database: a valid catalog with
  unique doors, one instance at every rendezvous, damage from two worlds on one pool, first-world
  attribution after a trip, a join from each world, a global payout and the shared respawn
- `tests/cadence.test.ts` — the world cadence on a throwaway database: one window per world with
  consecutive six-week steps, every shipped world open, a held world refusing entry while local
  travel works, the calendar and the next window, open now, hold and reset with their audit rows,
  and no stat change
- `tests/quests.test.ts` — a quest chain on a throwaway database: a claimed quest leaves the
  in-progress list, is counted as complete, and unlocks its follow-up only after the claim
- `tests/items.test.ts` — items over HTTP on a throwaway database: equipping and unequipping change
  the derived attack and power, a draught at full health is refused instead of consumed, a hurt
  character heals for the real amount, an experience tonic grants its experience, three granted
  swords are three independent instances, a tech weapon's strike is weak against a tech-weak enemy,
  two and four pieces of the Frontier Kit unlock their set tiers on top of the pieces' own defense,
  crafting spends materials and yields the recipe quantity, brewing advances alchemy while forging
  the pendant advances smithing, salvage removes only the salvaged row, and the market transfers the
  exact stack with its 5% tax
- `tests/schema.test.ts` — migrations, constraints, cascades and rollback, including the invite,
  shared-fight, loot-roll, guild, arena, faction-war and raid-lockout tables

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
| [docs/OPERATOR-TOOLS.md](docs/OPERATOR-TOOLS.md)                                 | Player management, live events and their boundary    |
| [docs/MILESTONE-2-REPORT.md](docs/MILESTONE-2-REPORT.md)                         | Milestone 2 completion report                        |
| [docs/MILESTONE-3-REPORT.md](docs/MILESTONE-3-REPORT.md)                         | Milestone 3 completion report                        |
| [docs/MILESTONE-4-REPORT.md](docs/MILESTONE-4-REPORT.md)                         | Milestone 4 (parties & group play) report            |
| [docs/MILESTONE-5-REPORT.md](docs/MILESTONE-5-REPORT.md)                         | Milestone 5 (guilds) report                          |
| [docs/MILESTONE-6-REPORT.md](docs/MILESTONE-6-REPORT.md)                         | Milestone 6 (PvP arena) report                       |
| [docs/MILESTONE-7-REPORT.md](docs/MILESTONE-7-REPORT.md)                         | Milestone 7 (faction wars) report                    |
| [docs/MILESTONE-8-PLAN.md](docs/MILESTONE-8-PLAN.md)                             | Milestone 8 (raids) plan                             |
| [docs/MILESTONE-8-REPORT.md](docs/MILESTONE-8-REPORT.md)                         | Milestone 8 (raids) report                           |
| [docs/MILESTONE-9-PLAN.md](docs/MILESTONE-9-PLAN.md)                             | Milestone 9 (content studio) plan                    |
| [docs/MILESTONE-9-REPORT.md](docs/MILESTONE-9-REPORT.md)                         | Milestone 9 (content studio) report                  |
| [docs/MILESTONE-10-PLAN.md](docs/MILESTONE-10-PLAN.md)                           | Milestone 10 (Postgres migration) plan               |
| [docs/MILESTONE-10-REPORT.md](docs/MILESTONE-10-REPORT.md)                       | Milestone 10 (Postgres migration) report             |

Contributions: see [CONTRIBUTING.md](CONTRIBUTING.md).
