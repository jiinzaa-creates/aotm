# AGE OF THE MULTIVERSE — QA Plan & Requirements Traceability Matrix

## 1. Test strategy

| Layer | Tool | Scope |
|---|---|---|
| Unit | `node:test` | formulas, loot rolls, XP curve, validators, content registry |
| Integration (HTTP) | `node:test` + real server on an ephemeral port, temp DB | auth, creation, travel, combat rounds, economy, persistence |
| Integration (WS) | `node:test` + `ws` client | presence, chat broadcast, same-origin/channel rules |
| Authority / abuse | integration tests written as adversarial scripts | forged stats, negative gold, double-spend, duplicate item, replay |
| Manual QA | script in `docs/06-QA-SCRIPT.md` | first-run UX, responsive layout, mobile, copy, dead buttons |

Rules: every bug fix lands with a test; every mutating endpoint has at least one
negative-path test; no test may be skipped to make a milestone pass.

## 2. Milestone acceptance gates

1. `npm run typecheck` clean.
2. `npm test` green, exit code captured (no piping that hides failure).
3. Server boots, `/api/health` returns `{ok:true, db:'ok'}`.
4. The milestone's happy-path script completes end-to-end.
5. The milestone's abuse script is rejected with 4xx and no state change.
6. Data still present after a server restart.

## 3. Requirements traceability matrix

Legend: **impl** = file(s) implementing it · **test** = covering test(s).
T-* = `tests/` suite names.

| # | Design requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R1 | Browser-playable, no download | ✅ | `web/`, Vite SPA | smoke: page loads |
| R2 | Persistent accounts | ✅ | `server/auth.ts`, `db.ts` | T-auth |
| R3 | Server-authoritative state | ✅ | `server/game/*`, `routes/*` | T-authority |
| R4 | Persistent characters across reload/restart | ✅ | `characters` table, `loadCharacter` | T-persistence |
| R5 | Modular world architecture | ✅ | `content/worlds.ts` + validator | T-content |
| R6 | 10 worlds, tiered power expectations | ✅ | `content/worlds.ts` | T-content |
| R7 | Dimensional travel with unlock requirements | ✅ | `game/travel.ts`, `routes/travel.ts` | T-travel |
| R8 | Character customization (species/origin/background/attributes) | ✅ | `content/species.ts`, `routes/characters.ts` | T-create |
| R9 | Server-only rare rolls (talent/physique/bloodline) | ✅ | `game/creation.ts` | T-create |
| R10 | 10 primary attributes affecting gameplay | ✅ | `game/derive.ts`, `formulas.ts` | T-formulas |
| R11 | Uncapped levels + XP curve + points | ✅ | `game/progression.ts` | T-progression |
| R12 | Titles / achievements / prestige | 🟡 | titles implemented, prestige deferred | T-progression |
| R13 | Modular ability framework (36 abilities, 6 trees) | ✅ | `content/abilities.ts`, `game/abilities.ts` | T-abilities |
| R14 | Ability mastery from use | ✅ | `game/combat.ts` | T-combat |
| R15 | Ability combos | ✅ | `content/abilities.ts` `comboWith` | T-combat |
| R16 | Tactical turn-based combat | ✅ | `game/combat.ts` | T-combat |
| R17 | Status effects & elemental interactions | ✅ | `game/status.ts`, `formulas.ts` | T-combat |
| R18 | Enemy AI archetypes | ✅ | `game/ai.ts` | T-combat |
| R19 | Boss phases, telegraphs, enrage | ✅ | `content/enemies.ts`, `game/combat.ts` | T-boss |
| R20 | Combat log + damage numbers | ✅ | combat response DTO, `CombatPanel` | T-combat |
| R21 | Exploration graph + scouting + hidden areas | ✅ | `game/exploration.ts` | T-explore |
| R22 | Random encounters, gathering, dungeons | ✅ | `game/exploration.ts`, `content/worlds.ts` | T-explore |
| R23 | Quest system (objectives, rewards, branches) | ✅ | `game/quests.ts`, `content/quests.ts` | T-quests |
| R24 | Loot: 9 rarities, affixes, guaranteed drops | ✅ | `game/loot.ts`, `content/items.ts` | T-loot |
| R25 | Equipment slots, comparison, upgrades, salvage | ✅ | `game/inventory.ts` | T-items |
| R26 | Economy: gold sinks, market, tax, audit log | ✅ | `game/market.ts`, `audit_log` | T-economy |
| R27 | Professions / crafting | 🟡 | gathering + salvage + enhancement; crafting recipes MVP-lite | T-items |
| R28 | Factions, reputation, ranks | ✅ | `content/factions.ts`, `game/factions.ts` | T-factions |
| R29 | Multiplayer presence | ✅ | `server/hub.ts` | T-ws |
| R30 | Chat (global/local) + private messages | ✅ | `hub.ts`, `routes/social.ts` | T-ws |
| R31 | Player profiles & leaderboards | ✅ | `routes/social.ts` | T-social |
| R32 | Shared world boss with contributions | ✅ | `game/worldboss.ts`, `hub.ts` | T-boss |
| R33 | Parties / guilds / PvP / raids | 🟡 | schema shipped (`migrations/0002_social_schema.sql`); systems in roadmap M19–M23 | T-schema (constraints, cascades) |
| R34 | Graphical presentation (art, FX, icons) | ✅ | `web/assets/`, CSS FX, SVG glyphs | manual |
| R35 | Responsive UI (desktop/tablet/mobile) | ✅ | `web/src/styles.css` | manual |
| R36 | All nav panels functional (no dead buttons) | ✅ | `web/src/App.tsx` gate | manual |
| R37 | Rate limiting, session security, CSRF guard | ✅ | `server/http.ts`, `auth.ts` | T-security |
| R38 | Anti-dupe / anti-exploit integrity | ✅ | transactions + CHECKs + audit | T-economy |
| R39 | Data-driven content + boot validation | ✅ | `content/index.ts` | T-content |
| R40 | Admin/content tooling | ⬜ | roadmap M24 | — |
| R41 | Monitoring/health | ✅ | `/api/health`, `/api/metrics/summary` | T-health |
| R42 | Backups | 🟡 | `scripts/backup.mjs` (manual run) | manual |
| R43 | Monetization layer | ⬜ | post-launch by design | — |

## 4. Milestone 2 — foundation and development infrastructure

Added at Milestone 2. Gate for every row: `npm run verify` (typecheck + lint + tests).

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R44 | Frontend application foundation | ✅ | `web/` (React 19 + Vite 7), panels and shell | `npm run build` |
| R45 | Backend application foundation | ✅ | `server/index.ts`, `server/http.ts` | T-api |
| R46 | Database connection and migration system | ✅ | `server/db.ts`, `server/migrate.ts`, `migrations/0001_initial.sql` | T-infra (up/down/adopt/checksum) |
| R47 | Environment configuration | ✅ | `server/config.ts`, `.env.example` | T-infra (defaults, overrides, invalid) |
| R48 | Shared type definitions | ✅ | `shared/api.ts` imported by server and client | `npm run typecheck` |
| R49 | Structured API and routing | ✅ | `RouteDef`, `Ctx`, `makeRouter` in `server/http.ts` | T-api |
| R50 | Error-handling framework | ✅ | `server/errors.ts`, error boundary in `http.ts` | T-infra (wire shape, 5xx redaction) |
| R51 | Logging framework | ✅ | `server/logger.ts` (JSON, levels, redaction, metrics) | T-infra (redaction) |
| R52 | Input validation | ✅ | `server/validate.ts`; register/login/character routes | T-infra + T-api (forged bodies) |
| R53 | Development scripts | ✅ | `scripts/dev.mjs`, `db.mjs`, `test.mjs`, `seed.mjs`, `backup.mjs` | exercised in this milestone |
| R54 | Production build and start scripts | ✅ | `npm run build`, `npm start` (`dist/` + API, one port) | `npm run build` exit 0 |
| R55 | Automated test infrastructure | ✅ | `node:test` suites + isolated test runner | 44 tests passing |
| R56 | Code formatting and linting | ✅ | `eslint.config.js`, `.prettierrc.json`, `.editorconfig` | `npm run lint`, `format:check` |
| R57 | Dependency management | ✅ | `package-lock.json`, `engines`, `.nvmrc` | `npm ci` |
| R58 | Git configuration and repository documentation | ✅ | `.gitignore`, `.gitattributes`, `README.md`, `CONTRIBUTING.md` | inspection |
| R59 | Modular folder structure | ✅ | `server/game`, `server/content`, `web/src`, `shared`, `migrations` | inspection |
| R60 | Health checks and operational monitoring | ✅ | `/api/health`, `/api/health/ready`, `/api/metrics` | T-api (health), readiness probe |
| R61 | Development seed clearly separated from production | ✅ | `scripts/seed.mjs` (production guard, API-driven, idempotent) | manual run |
| R62 | Backups and restore procedure | ✅ | `scripts/backup.mjs` (`VACUUM INTO`, integrity check, retention) | manual run |
| R63 | Tests never touch the developer database | ✅ | `scripts/test.mjs` isolated `MULTIVERSE_DB` | suite run leaves `data/` untouched |

## 5. Milestone 3 — persistent data model

Schema only: no gameplay system reads these tables yet. Gate for every row: `npm test`
(`tests/schema.test.ts`, 15 tests) against a real SQLite database built by the real migrations.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R64 | Normalized guild and guild-membership schema | ✅ | `guilds`, `guild_members` (`0002`), capacity trigger | T-schema: one guild per character, one owned guild per leader, roster cascade, member limit |
| R65 | Party and party-membership schema | ✅ | `parties`, `party_members` (`0002`), capacity trigger | T-schema: one party per character, one led party, size cap enforced by trigger, disband cascade |
| R66 | Friends / friend-request schema without duplicate pairs | ✅ | `friendships` (`0002`), generated `pair_low`/`pair_high` | T-schema: reverse direction collides, no self-friend, state machine |
| R67 | Mail with attachments, read/claim state and expiry | ✅ | `mail` (`0003`) | T-schema: recipient cascade, sender survives as NULL, gold/JSON-array checks |
| R68 | Player transaction ledger for every currency/item change | ✅ | `player_transactions` (`0003`) + append-only trigger | T-schema: update aborts, balance/item/self-trade checks |
| R69 | World event records with a schedule window | ✅ | `world_events` (`0004`) | T-schema: one active event per world, bad windows rejected |
| R70 | Achievement progress, unlock and claim state | ✅ | `achievements` (`0004`) | T-schema: unique per character, progress clamped, unlock matches target, claim only after unlock |
| R71 | Leaderboard snapshots and ranked entries | ✅ | `leaderboards`, `leaderboard_entries` (`0004`) | T-schema: unique board identity, unique rank, entry cascade, unrepresentable guild scope refused |
| R72 | Indexes and ownership rules for every new table | ✅ | `migrations/0002`–`0004`, cascade matrix in `docs/08` | T-schema: `PRAGMA foreign_key_check` empty after deletes |
| R73 | Every new migration has a working `down` section | ✅ | `0002`, `0003`, `0004` | T-schema: four-step rollback with populated tables |
| R74 | Constraints enforced in the database, not only in code | ✅ | unique, partial unique, `CHECK`, JSON typing, capacity and append-only triggers | T-schema: 16 tests covering every constraint class, the cascades and the rollback |

## 6. Known limitations recorded at MVP

- Single server node (SQLite writer). Correctness over horizontal scale until M25/M26.
- Combat is turn-based; no real-time raid mechanics.
- Guilds/parties/PvP are visible in the roadmap but not rendered in the UI. Their storage exists
  as of Milestone 3; no endpoint or panel uses it yet.
- Guild rankings are not representable yet: leaderboard entries are character rows, so a guild
  board waits for its own storage in the guild milestone.
- Art is generated illustration + procedural SVG; no animated character sprites (CSS FX
  provides motion).
- Prestige exists in data model but has no UI until the level-50 content pass.
