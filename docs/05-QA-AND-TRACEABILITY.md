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
| R6 | 13 worlds, tiered power expectations | ✅ | `content/worlds.ts` | T-content |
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
| R25 | Equipment slots, comparison, upgrades, salvage | ✅ | `game/inventory.ts` | T-items (`tests/items.test.ts`) |
| R26 | Economy: gold sinks, market, tax, audit log | ✅ | `game/market.ts`, `audit_log` | T-economy |
| R27 | Professions / crafting | 🟡 | gathering + salvage + enhancement; crafting recipes MVP-lite | T-items (`tests/items.test.ts`) |
| R28 | Factions, reputation, ranks | ✅ | `content/factions.ts`, `game/factions.ts` | T-factions |
| R29 | Multiplayer presence | ✅ | `server/hub.ts` | T-ws |
| R30 | Chat (global/local) + private messages | ✅ | `hub.ts`, `routes/social.ts` | T-ws |
| R31 | Player profiles & leaderboards | ✅ | `routes/social.ts` | T-social |
| R32 | Shared world boss with contributions | ✅ | `game/worldboss.ts`, `hub.ts` | T-boss |
| R33 | Parties / guilds / PvP / raids | ✅ | parties, group play, friend requests, guilds, the PvP arena, faction wars and four-player raids shipped (§6–§6.2) | T-social, T-party, T-loot, T-guild, T-arena, T-factionwar, T-raid, T-schema, build |
| R34 | Graphical presentation (art, FX, icons) | ✅ | `web/assets/`, CSS FX, SVG glyphs | manual |
| R35 | Responsive UI (desktop/tablet/mobile) | ✅ | `web/src/styles.css` | manual |
| R36 | All nav panels functional (no dead buttons) | ✅ | `web/src/App.tsx` gate | manual |
| R37 | Rate limiting, session security, CSRF guard | ✅ | `server/http.ts`, `auth.ts` | T-security |
| R38 | Anti-dupe / anti-exploit integrity | ✅ | transactions + CHECKs + audit | T-economy |
| R39 | Data-driven content + boot validation | ✅ | `content/index.ts` | T-content |
| R40 | Admin/content tooling | ✅ | `server/game/contentadmin.ts`, admin routes, Admin panel, `scripts/admin.mjs`; numeric overlay only — read/list/update/reset, not entity create/retire | T-admin, T-admin-cli, T-schema, manual |
| R41 | Monitoring/health | ✅ | `/api/health`, `/api/metrics/summary` | T-health |
| R42 | Backups | 🟡 | `scripts/backup.mjs` (manual run) | manual |
| R43 | Monetization layer | 🟡 | M31 ships the cosmetics store with gold prices and no stat effects; real-money purchase is still post-launch by design | T-cosmetics |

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
| R55 | Automated test infrastructure | ✅ | `node:test` suites + isolated test runner | 131 tests passing |
| R56 | Code formatting and linting | ✅ | `eslint.config.js`, `.prettierrc.json`, `.editorconfig` | `npm run lint`, `format:check` |
| R57 | Dependency management | ✅ | `package-lock.json`, `engines`, `.nvmrc` | `npm ci` |
| R58 | Git configuration and repository documentation | ✅ | `.gitignore`, `.gitattributes`, `README.md`, `CONTRIBUTING.md` | inspection |
| R59 | Modular folder structure | ✅ | `server/game`, `server/content`, `web/src`, `shared`, `migrations` | inspection |
| R60 | Health checks and operational monitoring | ✅ | `/api/health`, `/api/health/ready`, `/api/metrics` | T-api (health), readiness probe |
| R61 | Development seed clearly separated from production | ✅ | `scripts/seed.mjs` (production guard, API-driven, idempotent) | manual run |
| R62 | Backups and restore procedure | ✅ | `scripts/backup.mjs` (`VACUUM INTO`, integrity check, retention) | manual run |
| R63 | Tests never touch the developer database | ✅ | `scripts/test.mjs` isolated `MULTIVERSE_DB` | suite run leaves `data/` untouched |

## 5. Milestone 3 — persistent data model

Gate for every row: `npm test` (`tests/schema.test.ts`, 17 tests) against a real SQLite database
built by the real migrations. Parties and friend requests now read these tables through the API
described in §6; the remaining tables are still storage only.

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

## 6. Parties, friends and group play

Parties and friendships are the first systems served from the Milestone 3 tables, and milestone 19
is now complete: invitations, a cooperative shared encounter, three loot rules and party experience.
Guilds (milestone 20) are the second system served from the Milestone 3 tables: founding, invites,
ranks and permissions, a shared vault, five shared missions and two levelled upgrades, with a live
`guild` frame per change.

Gate for every row: `npm test` — `tests/social.test.ts` (lifecycle, push events), `tests/party-play.test.ts`
(three accounts, three live sockets, a fight both of them are in), `tests/party-loot.test.ts` (the
loot rules a kill cannot make deterministic), `tests/guild.test.ts` (four accounts, guild creation,
invites, ranks, the vault, missions, upgrades, handover and disband) and `tests/schema.test.ts`,
against a real server and database. Mail, world events, achievements and leaderboards remain
untouched.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R75 | Party lifecycle API (create, discover, join, leave, kick, promote, ready, settings) | ✅ | `server/game/party.ts`, `/api/party/*` in `server/routes.ts` | T-social: full lifecycle over HTTP; cross-world join refused |
| R76 | One party per character, enforced on create and join | ✅ | membership pre-check plus `party_members.char_id` UNIQUE and the capacity trigger | T-social: second create/join → 409; kicked/left character can group again |
| R77 | Party ownership: only the leader kicks, promotes or changes settings | ✅ | `requireLeader` in `party.ts`; actor from the session, never the body | T-social: non-leader → 403, kick self → 400 |
| R78 | Friend requests scoped to the addressee | ✅ | `server/game/friends.ts`, `/api/friends/*` | T-social: outsider and requester get the identical 404 |
| R79 | One friendship row per pair, removable and re-requestable | ✅ | generated `pair_low`/`pair_high` plus service checks | T-social: duplicate and reverse requests acknowledged identically, only one row; re-request after removal works |
| R80 | Every social body validated before it reaches a service | ✅ | `schema` bodies in `routes.ts`; 401 without a session | T-social: 400 invalid bodies, 401 anonymous; unknown names are not distinguishable |
| R82 | Friend requests cannot be used to enumerate characters or relationships | ✅ | one constant acknowledgement for every outcome, no listing of sent requests, one generic 404 for foreign and missing ids | T-social: identical bodies for unknown/existing/pending/accepted/blocked targets and for foreign/missing request ids |
| R83 | Open-party listing only offers parties the caller could join | ✅ | `openParties` omits full parties and returns nothing to a grouped caller | T-social: full party absent from the list, grouped caller gets an empty list |
| R84 | Party & friends panel, wired only to endpoints that exist | ✅ | `web/src/panels/Party.tsx`, `party` nav entry in `GameShell.tsx` | `npm run build`; manual QA step 10 in `docs/06` |
| R85 | Roster, listing and friend changes reach an open panel without a refresh | ✅ | `sendToChar` / `broadcastToWorld` in `server/hub.ts`; `notifyParty`, `announceOpenParties` and `notifyFriends` emit after the commit; `GameApi.onSocial` reloads the panel | T-social: join, promote, ready, kick, remove, request, accept and decline all arrive over the socket; the open listing is announced world-wide with no roster; outsiders are never sent a roster and the requester is not pinged |
| R86 | Changes another player makes to your party are announced in the UI | ✅ | `actorCharId` on the `party` event; `announcePartyChange` in `web/src/useGame.ts` toasts a kick, a disband or a promotion it did not make, whichever panel is open | T-social: every event names its actor; `npm run build`; manual QA step 10 |
| R81 | Social state survives a restart | ✅ | all state in SQLite; no in-memory party or friend store | T-social: party and friendship re-read after a restart; T-party: an open roll and an invitation outlive a restart |
| R87 | Party invitations reach only the invitee and lapse | ✅ | `party_invites`, `/api/party/invite` and `/api/party/invites/respond` in `party.ts` | T-party: the same answer for an unknown name, an out-of-world character and a delivery; expiry, decline notification and a full party's refusal |
| R88 | A party fights one shared encounter with one health pool | ✅ | `server/game/partycombat.ts`, `party_encounters` (`party_id` UNIQUE) | T-party: one row per party, both clients see the same hit points, one member's damage moves the other's bar; T-schema: one fight per party |
| R89 | Group fights are sized for the group and pay every participant | ✅ | `partyShares`/`partyEnemyHp` in `formulas.ts`; settlement in `partycombat.ts` | T-formulas: the pool and the split; T-party: a two-player enemy has 180 hit points and both members are granted experience and gold |
| R90 | Party combat keeps the solo rules: shared statuses, phase, telegraph, one log, one settlement | ✅ | the shared row is projected into each participant's encounter and written back after every exchange; the shared log files each exchange under its actor and reads another member's blow as theirs, never as "You" (`sharedLogFor`); the killing blow settles the group once | T-party: both participants' views follow the shared pool, the other member's blow is in the shared log under their name and never as "You", no per-member round markers, every participant is told the fight ended |
| R91 | Loot never skips the roll table and resolves on the server | ✅ | `server/game/lootroll.ts`, `loot_rolls`, `loot_roll_eligible`, `loot_roll_votes` | T-party: a drop that is not an awarded roll is not in an inventory, need beats greed, a pass leaves it unclaimed; T-loot: leader-takes and round-robin rotation |
| R92 | Loot rolls are unguessable and cannot hang | ✅ | one 404 for a missing roll and a foreign one; `LOOT_ROLL_TTL_MS` settlement on read | T-party: an outsider's vote answers `404 no_roll`, an overdue roll settles; T-loot: silence counts as a pass |
| R93 | A shared fight cannot outlive the leaver's membership | ✅ | `detachFighter` on leave/kick, `clearSharedFight` on disband | T-party: leaving clears the leaver's encounter and keeps the group's, disbanding removes the row; T-schema: cascades |
| R94 | A party can be left — and a leader can disband — while its shared fight is still running | ✅ | Leave party control in the combat strip (`web/src/panels/Combat.tsx`) calling `/api/party/leave`, then a state re-read; `useGame` re-reads state on `party` frames | manual QA step 10; T-party: leaving and disbanding cleanup |
| R95 | Founding a guild costs gold, validates its name and tag, and is unique | ✅ | `createGuild` in `server/game/guild.ts`; `GUILD_CREATE_COST`, name/tag patterns and the three per-account rates | T-guild: a short purse, a bad name and tag, case-insensitive name/tag clashes, one guild per character |
| R96 | Guild invitations are private, lapse, respect capacity and are consumed | ✅ | `guild_invites`, `/api/guild/invite` and `/api/guild/invites/respond`; one acknowledgement for every outcome; accepting deletes every invitation to that character, and the guild view filters/sweeps lapsed or already-joined invitees | T-guild: unknown name equals a delivery, invitee-only inbox, decline, expiry, a full guild's refusal, an accepted invitation leaving the leader's pending list, a lapsed one swept from the guild view |
| R97 | Ranks and permissions are enforced from the roster, never the request | ✅ | `GUILD_RANKS` in `server/content/guilds.ts`; `requirePermission` and the roster hierarchy in `setGuildRank`/`kickFromGuild`/`purchaseGuildUpgrade` | T-guild: recruit cannot invite or buy, officer edits the motto and promotes a member, only the leader makes officers, a member cannot kick an officer |
| R98 | The vault moves items only in the permitted direction, within a finite capacity, and is logged | ✅ | `depositItemToGuild`/`withdrawItemFromGuild`/`depositGoldToGuild`, `guild_bank`, `guild_bank_log` | T-guild: a recruit deposits but cannot withdraw, a member takes their item back, the ninth stack is refused, gold comes from the character, the log names the mover |
| R99 | Guild missions advance from guild actions and pay exactly once | ✅ | `advanceMissions`/`recordGuildKill` in `guild.ts`; `guild_missions` | T-guild: banked gold finishes War Chest and starts the next mission, a repeat deposit pays nothing, two items finish Stockpile, one real kill finishes First Blood |
| R100 | Upgrades spend the treasury and change limits the next request feels | ✅ | `purchaseGuildUpgrade`, `bankSlotLimitFor`, `memberLimitFor`; `guild_upgrades` | T-guild: Deep Vault raises capacity 8→12, the next level is refused when the treasury is short, the third level caps, Great Hall raises the roster to 24, an invented upgrade is a 404 |
| R101 | Leadership, leaving and disbanding are permission-checked and cascade | ✅ | `transferGuildLeadership`, `leaveGuild`, `disbandGuild`; foreign keys and cascades in `0006` | T-guild: a leader cannot leave, handover moves the badge, the old leader cannot disband, a member leaves, disbanding clears roster, invitations, vault, missions and upgrades; T-schema: cascades and `PRAGMA foreign_key_check` |

### 6.1 Milestone 21 — PvP arena

Gate: `npm test` (`tests/arena.test.ts`, 11 subtests) against a real server, plus `tests/schema.test.ts`
for the six new tables. Two live accounts are required for the queue cases.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R102 | Ratings are seasonal Elo with a floor, a narrowing K and a soft reset | ✅ | `applyRating`/`ratingRow` in `server/game/arena.ts`; `ARENA_RATING`, `ARENA_SEASON` in `server/content/arena.ts`; `pvp_ratings` keyed by `(char_id, season)` | T-arena: a new rating is 1000, a rated bout moves it, a past-season row is read without collision; T-schema: rating floor and composite key |
| R103 | A defense team is a server snapshot and cannot change mid-match | ✅ | `setDefense`, `snapshotDefense`, `pvp_defense_teams`; client-supplied power is not read; an active match refuses a change | T-arena: the snapshot has server power, a forged power is ignored, saving tactics without a refresh keeps the version, an invented tactic is a 400 |
| R104 | An asynchronous bout always has an opponent and resolves every round on the server | ✅ | `startAsyncMatch`, `submitArenaAction`, the defense policy, 50-round cap; rewards and rating in one transaction | T-arena: match is created against the stored defense, attacks resolve, the defender sees the mirrored result, the second challenge is refused |
| R105 | Live actions stay hidden, the timer guards, and missed turns forfeit | ✅ | `joinQueue`/`tryPairQueue`, `submitArenaAction` pending actions, `sweepArenas` on a 5-second interval, missed-turn counter | T-arena: first action waits with round 0, both actions resolve round 1, a timeout auto-guards, the second missed turn forfeits, state survives restart |
| R106 | Rewards are paid once and seasons pay a top-finisher purse | ✅ | `credit`, `pvp_payouts` primary key, `settleSeasonRewards`, title awards; gold and XP ledger entries | T-arena: an unrated fifth pair pays no gold, the past-season rank 1 pays 2500 once, a repeated read pays nothing; T-schema: duplicate payout is refused |
| R107 | Win trading and rating farming are limited | ✅ | `pairMultiplier` 24-hour window (full/partial/zero), same-user exclusion in matching, guildmate multipliers, five rated defenses per day, peak rating for payouts | T-arena: pair value falls and the fifth bout is unrated with no gold, the sixth defense is unrated and the log says why, a user cannot challenge their own defense |
| R108 | Arena routes are authenticated, origin-checked and rate-limited; one active match per character | ✅ | `server/routes.ts` arena block; partial unique indexes `idx_pvp_one_active_*`; `ARENA_LIMITS` | T-arena: anonymous 401, foreign origin 403, unknown match 409, invented action 400, one match at a time; T-schema: active-match uniqueness |
| R109 | War windows are server-created once per world and cycle and settle once | ✅ | `ensureFactionWars`, `settleDueWars`, `sweepFactionWars`; `faction_wars` unique `(world_id, cycle)` and settled-time check; 30-second sweeper | T-factionwar: eight fronts on a fresh database, a closed window refuses supply, a due window settles once, repeated reads do not settle twice; T-schema: unique cycle, window order, winner only when settled |
| R110 | Contribution is server-calculated from kills and supplied gold, capped per character | ✅ | `recordFactionKill`, `addPoints`, `supplyWar`; `FACTION_WAR` values; `faction_war_ledger` | T-factionwar: a level-5 kill is 3 points, 500 gold is 50 points, the ledger records source and gold, a second 50-gold supply after 500 points is refused, supply below the minimum and to a neutral world are refused |
| R116 | Shared party kills and world-boss kills move the front for every participant | ✅ | `settleSharedVictory` calls `recordFactionKill` per participant with the fight's world; `settleWorldBossVictory` calls it for every payout, once per contributor; the shared log names the contribution | T-factionwar: a two-faction party kills one Mist Shinobi and both members gain 3 points; a world boss pays every contributor 7 points in the boss's world; both awards land in the same ledger with their own cap |
| R111 | Supplying a war spends gold once and cannot be run without an oath or an open window | ✅ | `supplyWar` transaction: `spendGold`, `addPoints`, `saveCharacter`, audit; 12/min rate limit | T-factionwar: balance falls by exactly 500, one ledger row, unsworn supply 400, closed window 409 |
| R112 | The leading faction takes the world at settlement; below the threshold nothing flips | ✅ | `settleDueWars` aggregates contributions, minimum 20, deterministic points/faction ordering, upserts `faction_territories` | T-factionwar: 50 vs 40 makes Wardens owner, history names the winner, a second read does not settle again; T-schema: one owner per world |
| R113 | Holding a world gives real effects: +10% experience, remote quartermaster and 10% discount | ✅ | `territoryXpMultiplier` in `settleVictory`; `controlsWorld` in `vendorAccess` and `vendorPrice`; UI shows the bonus and discount | T-factionwar: `territoryXpMultiplier` returns 0.1 for the holder, the quartermaster is reachable from a non-hub location in a controlled world, `price < basePrice`, discount chip shown |
| R114 | Quartermaster stock is faction, rank, level, location and gold gated; prices are server-side | ✅ | `FACTION_VENDORS`, `vendorView`, `buyFactionItem`; `priceFor` markup/discount; item generation uses the declared rarity | T-factionwar: a rival is refused, an unsworn character has no vendor, a 0-rep character cannot buy the 300-rep relic, a moved member can buy at Cinderfall, a potion purchase moves gold and bag, invented stock is 404; T-schema: war and ledger constraints |
| R115 | War and vendor routes validate bodies and are authenticated and rate-limited | ✅ | `warSupplySchema`, `factionVendorSchema`, `server/routes.ts` faction block | T-factionwar: unauthenticated war read 401, unknown world 404, supply below minimum 400, unknown stock 404 |

### 6.2 Milestone 23 — four-player raids

Gate: `npm test` (`tests/raid.test.ts`, two tests) against a real server, plus
`tests/schema.test.ts` for `0009_raids.sql`. Four real accounts are required for entry and lockout.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R117 | A raid needs exactly four present, ready characters and its leader opens it | ✅ | `entryIssueFor` in `server/game/raids.ts`; `startRaid` in `server/game/combat.ts`; `/api/raids/enter` | T-raid: a three-member party, a non-leader and an unready party are refused; a member away from the entrance, below level or below power is refused with its reason; four ready characters create the shared encounter |
| R118 | Four-player raid health is one authoritative shared pool | ✅ | `party_encounters` reused with `raid_id`; `partyEnemyHp(base, 4)`; every participant gets an encounter row | T-raid: the Spire has 52,500 hp, all four clients see four fighters and the same boss, and one member's action moves the shared pool |
| R119 | Scripted mechanics fire at health thresholds, once each, and affect the group | ✅ | `RaidDef.mechanics` in `server/content/raids.ts`; `applyRaidMechanics` in `server/game/partycombat.ts`; `mechanics_json` on the shared row | T-raid: the 80% quake damages every participant and appears in the log, the 50% script applies `fortify` and it expires after its four-round window, and a second action does not fire the same mechanic again; the Drowned Cathedral's Perfect Pitch heals 12% of the shared pool, is visible to every raider, stays at or below maximum health and does not fire twice |
| R120 | A clear locks every participant for the weekly period, once | ✅ | `raid_lockouts` primary key `(char_id, raid_id, period_start)`; `recordRaidClear` called from `settleSharedVictory` | T-raid: all four raiders receive a lockout, re-entry is refused, the lockout survives a restart; T-schema: one row per character/raid/week, period and cascade checks |
| R121 | Raid content and routes are validated and discoverable | ✅ | `RAIDS` content; boot validation for location/boss/mechanics; `/api/raids`, raid view in `GameState`, Raids panel | T-raid: the view exposes two raids, three mechanics, boss stats and lockout; T-content: raid references resolve; `npm run build` |

### 6.3 Milestone 24 — content management tools

Gate: `npm test` (`tests/admin.test.ts`, one end-to-end test) against a real server, plus
`tests/schema.test.ts` for `0010_content_management.sql` and `npm run build` for the admin panel.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R122 | Admin authority is explicit and cannot be self-granted | ✅ | `users.role` with a CHECK; `readSession` reads the current role; `adminChar` refuses players before any content work; `scripts/admin.mjs` grants/revokes and refuses to remove the last admin | T-admin: a player receives `403 admin_required` on list, update and reset; a CLI-granted account succeeds, and `/api/me` reports the role; T-admin-cli: the real CLI lists, grants idempotently, refuses the last-admin revoke and revokes once another admin exists; T-schema: role default and constraint |
| R123 | Numeric content can be tuned live and reset to authored values | ✅ | `CONTENT_KINDS`, per-field ranges and `applyContentTuning` in `server/game/contentadmin.ts`; overrides applied before boot validation in `server/index.ts`; `POST /api/admin/content/:kind/:id` and `/reset` | T-admin: enemy level/hp, item tier, ability power/cooldown and a raid threshold change the public codex/state immediately; the tuned enemy health is used by a real `/api/combat/start` encounter; a mixed valid/invalid patch writes neither field or revision; invalid field, range and integer values are refused; reset restores the authored numbers; T-schema: one override row per field, JSON and kind checks |
| R124 | Every tuning change has a durable before/after audit trail and survives restart | ✅ | `content_tuning`, `audit_log` events `content_update`/`content_reset`, `GET /api/admin/audit`; boot overlay reapplication | T-admin: four updates produce four audit rows naming the actor and old/new values; the revision and tuned values survive a restart; reset writes a fifth audit row and a second reset is a no-op; T-schema: cascade of the actor link |

### 6.4 Milestone 25 — Postgres migration

Gate: `npm test` (the SQLite suites unchanged plus `tests/postgres.test.ts` against a real embedded
PostgreSQL 19 cluster and `tests/sql.test.ts`), `npm run typecheck`, `npm run lint`,
`npm run format:check` and `npm run build`.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R125 | Postgres replaces SQLite for every service when configured, with no game-rule fork | ✅ | `server/config.ts` `DATABASE_URL`; `server/db.ts` facade selects `SqliteBackend` or `PostgresBackend`; unset keeps SQLite | T-postgres: registration, character creation, state read and restart all use the Postgres server; T-api and the other SQLite suites still pass unchanged |
| R126 | The primary is a bounded pool with a statement timeout and visible metrics | ✅ | `server/pg-worker.mjs` `new Pool({ max, statement_timeout })`; `DATABASE_POOL_MAX`, `DATABASE_STATEMENT_TIMEOUT_MS`; `/api/metrics` exposes pool max/total/idle/waiting and query counts | T-postgres: the suite configures and observes a max of 6 on both pools, health reports Postgres and 0015; T-infra: the default 10 and 1–50 bounds validate |
| R127 | An optional read replica serves only public snapshot reads and falls back safely | ✅ | `DATABASE_REPLICA_URL`; `readAll`/`readOne` route to the replica; `leaderboards()` and `arenaLadder()` use them; writes, transactions, personal state and admin reads stay primary; a replica error records a fallback and retries primary | T-postgres: leaderboard reads increment the replica counter while the following write stays on the primary; T-infra: a replica without a primary is refused |
| R128 | The Postgres schema matches the SQLite contract and is reversible | ✅ | `migrations/postgres/0010_baseline.sql` plus numbered follow-ups: all domain tables, indexes, generated friendship columns, partial indexes, BIGINT timestamps, JSON checks, capacity and append-only triggers; `0011_live_events_and_player_ops.sql` mirrors the SQLite operator migration, `0012`/`0013` widen the channel check for `war` and `quest`, `0014` adds beta telemetry, `0015` adds the cosmetics tables, `0016`/`0017` add the season pass and its cap, `0018` adds housing, and `0019` adds `boss_damage.world_id`; every file has a down section | T-postgres: information_schema checks the tables, constraints, triggers and version `19`; the migration CLI rolls back `0019` and confirms the contribution world column is gone while housing, the season cap, cosmetics and telemetry survive, then reapplies every follow-up and confirms the column and tables are back |
| R129 | The Postgres runner has the same ledger, checksum and rollback discipline as SQLite | ✅ | `server/migrate-postgres.ts`: `schema_migrations`, sha256 checksums, `baseline_populated` adoption, transactional up/down, status; `scripts/db.mjs` selects the backend | T-postgres: status reports 0019, rollback removes the newest migration while the baseline survives, migrate reapplies `0010` through `0019` in order |
| R130 | Existing parameterised SQL binds safely on Postgres | ✅ | `server/sql.ts`: quote/comment-aware `?` → `$n`, `INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`, scalar `MAX`/`MIN` → `GREATEST`/`LEAST`; `server/pg.ts` validates placeholder counts and normalises unique/foreign-key errors | T-sql: numbering, quoted and commented `?`, conflict idempotency, scalar rewrite; T-postgres: the real gameplay SQL path runs end to end |
| R131 | A real Postgres integration suite covers the risky paths | ✅ | `tests/postgres.test.ts` starts `embedded-postgres`, migrates, boots the real server and drives HTTP | T-postgres: baseline schema, registration and creation, player/admin tuning, a tuned encounter, mixed-patch rollback, replica counters, restart persistence, CLI rollback/reapply |
| R132 | Operators can configure, inspect and back up both engines honestly | ✅ | `.env.example`, README config/scripts/docs; `npm run db:status/migrate/rollback/reset` work on both; `scripts/backup.mjs` refuses Postgres and points to provider snapshots/`pg_dump` | Manual: `db:status`, `db:reset` and the embedded suite exercise the Postgres CLI; backup refusal is documented and checked |

### 6.5 Post-M25 operator tools — player management and live events

Gate: `npm test` (`tests/admin-ops.test.ts` plus the updated `tests/schema.test.ts` and
`tests/postgres.test.ts`), `npm run typecheck`, `npm run lint`, `npm run format:check` and
`npm run build`. Last full run: **164 tests, 164 pass, 0 fail** (146 before the operator pass, plus
its two tests, plus one item suite that closes the previously empty T-items reference, plus the war
channel test and the three item-trait tests; the quest channel is covered inside the operator
suite, and the M26 gateway adds eleven tests); typecheck, lint and format clean; production bundle
411.22 kB JS / 56.00 kB CSS.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R133 | Operators can find and inspect any account without seeing secrets | ✅ | `GET /api/admin/players` (username or character-name search, online/last-seen/level/character count) and `GET /api/admin/players/:id` (role, ban state, session count, every character's level, XP, gold, power and location); `adminChar` gates both | T-admin-ops: a player receives `403 admin_required`; an admin finds the account by username and by character name and reads its detail; no password or token field is exposed |
| R134 | Value grants are exact, bounded and recorded twice | ✅ | `adjustGold` (integer, ±1,000,000, clamped at zero), `grantAdminXp` (exact: talent and event multipliers off), `grantAdminItem` (server-generated at a validated rarity, quantity 1–99, inventory-capacity check); each writes `audit_log` and an append-only `player_transactions` row with kind `admin` | T-admin-ops: +500 and a clamp to zero, zero/negative amounts refused, XP `+10` lands as exactly 10, an epic item appears in the bag with its rarity, unknown templates and rarities are refused; T-schema: the ledger's admin kind and checks already exist |
| R135 | Account role and access changes are immediate, guarded and audited | ✅ | `setPlayerRole` (last-admin refusal), `banPlayer` (self-ban and admin-target refusals, permanent or timed, deletes sessions, closes sockets), `unbanPlayer`, `signOutPlayer`; `readSession` joins ban state and the login route refuses a banned account | T-admin-ops: sole admin cannot self-demote; promotion is visible on the player's next `/api/me`; sign-out invalidates a fresh cookie; a ban returns `403 account_banned`, the old cookie returns `401`, a banned admin target is refused, and unban restores login; everything appears in the activity feed |
| R136 | Events are valid, schedulable, scoped and endable | ✅ | `server/game/events.ts`: kind, label, note, multiplier 1.1–10, world existence, duration 5–10,080 minutes, 20-open cap; `POST /api/admin/events`, `POST /api/admin/events/:id/end`, `GET /api/admin/events`, public `GET /api/events` | T-admin-ops: out-of-range multiplier and duration are refused, a scheduled event is not live, a world-scoped event is not live for a character elsewhere, early end works once and a second end is `400 event_already_ended`; restart keeps the schedule |
| R137 | Live multipliers reach real rewards and are visible to players | ✅ | `eventModifiers` read by `grantXp`, solo and party kill gold/drop rolls, world-boss payouts and `claimQuest`; `rollLootTable` drop multiplier; `GameState.events` banner and `{type:'event'}` socket refresh | T-admin-ops: a real construct kill pays exactly double gold and (within rounding) double experience while both events run, both appear in state with time left, ending XP removes it from the banner; a quest turn-in under combat gold still pays its authored gold and the balance rises by exactly that, while a quest event doubles the payout; a doubled 50% loot entry always drops in the deterministic loot test |
| R138 | Operators can fully customise a character without bypassing validation | ✅ | `customizationFor`, `updateCharacterProfile` and `setAbilityKnowledge` in `server/game/playermanagement.ts`; `GET`/`POST /api/admin/characters/:id/customization` and `POST /api/admin/characters/:id/abilities`; every id re-checked against `server/content/species.ts`, `factions.ts` and `abilities.ts`; `deriveStats` recomputed after every change; `admin_player_profile` / `admin_player_ability` audit rows; socket `{type:'player'}` refresh | T-admin-ops: a player is refused `403`; the admin reads the sheet and catalogs, then changes name, race, origin, background, alignment, talent, physique, bloodline, potential, level, XP, all ten attributes, points, prestige, professions, titles and faction in one call and sees each field on the player's own `/api/state`; unknown race/talent/faction, XP above the curve, an attribute of 500 and mastery 11 are refused; an art learned at mastery 7 is visible to the player, re-set to 2, forgotten, and an unknown art is `404`; the sheet and audit rows survive a restart |
| R139 | Items behave as individual instances and consumables apply or refuse honestly | ✅ | `addItem` stacks only materials and consumables; `grantAdminItem` generates one instance per unit; both the bag path and the combat item action apply heal/energy/stamina/XP, refuse a no-op with `400 no_effect` without consuming, and report the real amounts; the item card names the experience effect | T-items: equip raises attack and power and unequip restores both; a draught at full health is refused and kept in and out of combat; 5 hp + a minor draught lands on 95; an Insight Tonic grants experience and is consumed; three granted swords are three rows with distinct ids, each quantity 1, and only one equips; crafting spends materials and yields two draughts; salvage removes one row and yields dust; the market moves the exact row at price minus 5% tax |
| R140 | Faction war contribution honours a live `war` event | ✅ | `EVENT_KINDS` and `eventModifiers().war` in `server/game/events.ts`; `recordFactionKill` multiplies the level-derived base before `addPoints`, so solo, party and world-boss kills share one boost; `migrations/0012_war_event_channel.sql` widens the kind CHECK in both trees | T-factionwar: the admin event form lists `war`, a doubled world-scoped event makes a level-5 kill pay 6 instead of 3 and writes 6 to the ledger; T-schema: `live_events` accepts `war` and still refuses an unknown kind |
| R144 | Quest payouts have their own `quest` channel, separate from combat gold | ✅ | `EVENT_KINDS` and `eventModifiers().quest` in `server/game/events.ts`; `claimQuest` reads the multiplier for the character's world and grants the rounded boost, so `gold` events cannot touch a turn-in; `migrations/0013_quest_gold_event_channel.sql` widens the kind CHECK in both trees; the Admin form offers a Double quest gold preset | T-admin-ops: with Double gold live, claiming Hedge Patrol pays exactly 70 and the balance rises by 70; after starting a doubled quest event, claiming The Hollow Ledger pays 280 and the balance rises by 280, and the ended event leaves the player's banner; T-schema: `live_events` accepts `quest`; T-postgres: rollback of `0013` refuses `quest` while `war` still inserts, and reapply accepts it |

### 6.6 Item traits wired into play

Gate: `npm test` (`tests/items.test.ts` plus the full suite), `npm run typecheck`, `npm run lint`,
`npm run format:check` and `npm run build`.

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R141 | An equipped weapon's element decides what a plain or heavy strike is made of | ✅ | `weaponElement` from `loadItemBonuses().equipped.weapon` in `server/game/combat.ts`; both strike paths pass it to `rollDamage`, colour the damage number with it and log weakness or resistance | T-items: a tech pistol on a level-1 character against the tech-weak Training Construct logs "weak to tech", so the 1.5× multiplier was actually rolled |
| R142 | Gear sets pay tiered bonuses for equipped pieces | ✅ | `ITEM_SETS` / `ITEM_SET_BY_ID` in `server/content/items.ts`; `loadItemBonuses` counts equipped `setId`s and folds every reached tier into attack, power, defense, health, energy, crit and evasion; boot validation refuses unknown sets, non-weapon elements and sets with too few pieces | T-items: two Frontier pieces add the 2-piece +6 defense on top of the cap's own 4, the third piece adds only its 5 defense, and the fourth adds +40 max health; T-content: boot validation passes |
| R143 | Crafting advances the profession that matches its output | ✅ | `craft` in `server/game/inventory.ts` increments smithing for weapon/armor/accessory/relic output and alchemy for consumables via `EQUIPMENT_KINDS` | T-items: brewing two draughts advances alchemy and not smithing; forging the Aether Pendant advances smithing and not alchemy |

### 6.7 Hub scale-out (M26)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R145 | Live sockets can run in a separate process without the game process accepting `/ws` | ✅ | `server/gateway.ts` owns `WebSocketServer`, authenticates with the shared session read and sends `hello`; `server/index.ts` skips `attachHub` when `HUB_MODE=remote` | T-gateway: a client gets `hello` from the gateway port; a socket to the game port fails to upgrade |
| R146 | Push frames fan out over Redis to the right clients | ✅ | `server/redis.ts` (RESP2 publish/subscribe with reconnect and `unsubscribe`) and `server/bus.ts` channels `aotm:world:<id>`, `aotm:char:<id>`, `aotm:all`, `aotm:kick:<id>`; `hub.ts` publishes in remote mode, the gateway subscribes and filters by world/character, subscribes a character on its first socket and unsubscribes both channels on its last close | T-gateway: global chat reaches both gateway clients and is written once; PMs deliver plus a self copy; an operator event `broadcastAll` reaches a gateway client; one character with two sockets holds one subscription and the last close removes both channels while another character keeps its own, and a reconnect subscribes again |
| R147 | Worlds are sharded across gateways and a wrong gateway refuses the client | ✅ | `server/shard.ts` stable `fnv1a` world hash; `GATEWAY_SHARDS`/`GATEWAY_SHARD`; the gateway closes with 4003 and a `wrong shard for world …` reason, and re-checks on `refresh` | T-gateway: a character moved to a world on the other shard is closed with code 4003 |
| R148 | Presence survives the process split and stale entries expire | ✅ | gateway `POST /api/internal/presence` (bearer `INTERNAL_TOKEN`); `applyPresenceUpdate` feeds `nearby`, `/api/health.online` and admin online flags; a 30s heartbeat plus a 90s `sweepStalePresence` removes a crashed gateway's ghosts | T-gateway: `/api/state.nearby` and health.online see both gateway clients; an operator sign-out closes the socket with 4002 |
| R149 | Remote mode is configured safely and refuses half a configuration | ✅ | `server/config.ts`: `HUB_MODE`, `REDIS_URL`, `INTERNAL_TOKEN` (≥16), `GATEWAY_PORT`, `GATEWAY_SHARDS`, `GATEWAY_SHARD`, `GAME_HTTP_URL`; remote without Redis or a token fails boot; internal routes return 503 when no token is set | T-gateway: defaults and remote boot succeed; typecheck/lint cover the invalid branches |

### 6.8 Performance pass (M27)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R150 | Every database statement is timed and grouped without unbounded growth | ✅ | `server/profiling.ts`: `recordQuery` from the `server/db.ts` facade (`all`, `one`, `run`, `readAll`, `readOne`), whitespace-normalised key, 160-character cap, 200-statement map with a `truncated` overflow counter | T-infra: formatting variants group into one statement; totals, average, maximum and slow count are right; 260 distinct statements keep 200 and report 60 dropped |
| R151 | Operators can see the most expensive statements and slow queries are logged | ✅ | `GET /api/metrics.queries` (totals, average, maximum, slow count, top ten by total time); a statement at or above `SLOW_QUERY_MS` (default 100 ms) logs one `slow_query` warning per statement per five seconds through the redacting logger | T-api: `/api/metrics.queries` has real totals and a top list after traffic; T-infra: the slow statement is counted and logged once |
| R152 | Responses are trimmed on the wire without changing the DTO | ✅ | `server/http.ts` gzips API JSON and text/JS/CSS/JSON/SVG assets over 1 kB when accepted, always sends `Vary: Accept-Encoding`, and caches compressed assets by path and validator | T-api: `/api/state` is gzipped on request and plain on `identity`, and still parses to the same character; T-infra: an asset gzips to its exact source bytes |
| R153 | Static files and public content revalidate instead of resending | ✅ | Weak `ETag` from size and mtime, `304` on a matching `If-None-Match`, immutable one-year cache for hashed `assets/*`, `no-cache` shell, `HEAD` without a body; `/api/bootstrap` has a content-version ETag and `public, max-age=300`; personal state stays `no-store` | T-infra: ETag, `304`, immutable asset, `no-cache` shell and `HEAD`; T-api: a real bootstrap `304` with an empty body |
| R154 | The state payload cannot grow back unnoticed | ✅ | `buildState` reads discoveries and presence once and reuses them; `/api/state` has a 24 kB uncompressed budget in the API suite (measured 16.7 kB, 5.5 kB gzipped) | T-api: payload under budget and the same character after a gzip round trip |
| R155 | The 200-socket path is measured after the performance changes | ✅ | `scripts/load-gateway.mjs` (`npm run load:gateway`): 200 accounts, three connect/close waves, gateway counters, heap band, RSS report and Redis subscription counts against baseline | Load run after M27: clients 200→0, characters 200→0, subscriptions 412→12 and Redis 412→12 every cycle; heap 38.2 / 34.9 / 31.3 MiB; PASS |

### 6.9 Security hardening (M28)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R156 | Every response carries baseline security headers | ✅ | `securityHeaders()` in `server/http.ts`: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`; `Strict-Transport-Security` in production only; API responses add `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; the shell CSP adds `object-src 'none'`, `base-uri 'self'` and `form-action 'self'` | T-api: a real API response has the API CSP, `nosniff`, `Permissions-Policy` and no HSTS outside production; T-infra: the static asset has `nosniff` and `object-src 'none'` |
| R157 | A failed sign-in is auditable without storing a secret | ✅ | `POST /api/auth/login` writes `audit(null, 'auth_failed', { username, ip })` before the 401; the 10-per-10-minute auth limiter bounds the write rate; the password never enters the row | T-admin-ops/T-security: `auth_failed` rows fire the medium rule; no password field exists in the audit detail |
| R158 | Operator anomalies are explainable and surface on demand and in the log | ✅ | `server/game/alerts.ts`: nine threshold rules over `audit_log` (role changes 3, bans 3, sign-outs 5, gold/XP/item grants 10, sheet edits 5, content edits 10, failed sign-ins 10), 5–1440 minute window, severity order; `GET /api/admin/alerts?window=` is admin-only; a 60-second sweeper logs each rule once per 15-minute bucket | T-security: exactly at threshold, below it, outside the window, unrelated events, severity ordering and sweeper safety; T-admin-ops: player `403`, admin rule list |
| R159 | An external reviewer gets a complete, honest brief | 🟡 | `docs/PENTEST-SCOPE.md`: target, in-scope surfaces, deliberate choices, out-of-scope systems, local and production-like reproduction, reporting format. The review itself has not been run | Pending the external review; no pentest result is claimed |

### 6.10 Closed beta (M29)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R160 | Beta telemetry records milestones without collecting personal data | ✅ | `server/game/telemetry.ts`: a closed eight-name event set, `char_ref`/`user_ref` opaque ids, no foreign keys; `boundProps` keeps at most 8 short keys with ≤80-character text and ≤512-byte JSON; table `telemetry_event` (`0014`) enforces name and property-bag length in both engines | T-beta: the row, the bounded bag, the dropped nested/long keys and long text; T-schema: an oversized name or bag is refused by the table; T-postgres: the table exists after `0014` |
| R161 | Operators can see where new players stop | ✅ | `server/game/beta.ts` `onboardingFunnel`: seven ordered steps (account, character, first fight, first win, level 2, first quest, second world) counted as distinct accounts in the window with conversion and drop-off | T-beta: exact counts, distinct accounts, ordering, conversion and drop-off; rows outside the window are excluded |
| R162 | A balance sweep is readable and reproducible | ✅ | `betaOverview().balance`: level bands (1–4 … 40+), fight starts, wins, losses and win rate from telemetry, character gold total and average, open market listings; every figure is one plain aggregate | T-beta: window clamping, combat totals and win rate, band coverage, activity days; T-admin-ops: a real admin report has seven steps and six bands |
| R163 | The report is admin-only and the data has a retention limit | ✅ | `GET /api/admin/beta?days=` behind `adminChar` (a player gets `403 admin_required`), 1–90-day window; a six-hour sweeper runs `pruneTelemetry(TELEMETRY_RETENTION_DAYS)` (default 90, configurable 1–3650) | T-admin-ops: player `403`, admin report with a clamped window; T-beta: pruning removes only rows older than the window |

### 6.11 Production release (M30)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R164 | A release has an identity the server reports | ✅ | `server/release.ts` validates `dist/release.json` once (version, content version, commit 7–40 hex, build time); `GET /api/version` adds Node version, process start and `source: manifest|dev`; a malformed or missing manifest degrades to a development identity instead of inventing a commit | T-release: round trip, rejected fields, dropped bad commit, dev and manifest fallbacks; T-api: `/api/version` matches the health content version |
| R165 | A deploy can prove it serves the intended build | ✅ | `scripts/release.mjs` builds and writes the manifest; `--verify <url>` compares version, content version and commit with the target's `/api/version` and exits 1 on a mismatch or a target with no commit | Live drill: exit 0 against the same build and exit 1 against a server serving another manifest, naming all three mismatches |
| R166 | A backup is verified, recorded and restorable | ✅ | `scripts/backup.mjs` keeps `VACUUM INTO` + integrity check + retention and now records `last_backup_at`/`file`/`bytes` in `meta`; `scripts/restore.mjs` checks integrity, the migration ledger and row counts, keeps a pre-restore copy, clears WAL files and verifies the result; both refuse a Postgres configuration | T-backup: verified snapshot with freshness, retention to two, a deleted row restored with a safety copy, a corrupt and a missing snapshot refused, Postgres refused |
| R167 | Monitoring has a standard scrape format | ✅ | `server/monitoring.ts` `prometheusText()`: up, status, uptime, requests by status, errors, sockets, memory, database up/bytes/rows, query totals, slow count, pending migrations, content info and backup age; labels escaped, no `NaN` | T-monitoring: expected families, escaping, no `NaN`; T-api: the scrape answers 401 without the token and 200 with it |
| R168 | The scrape is not public | ✅ | `GET /metrics` returns `404` when `METRICS_TOKEN` is unset and `401` with a missing or wrong bearer token; the comparison is constant-time; the token must be at least 16 characters or the boot fails | T-monitoring: null, wrong and lowercase tokens rejected; T-api: 401 and 200 |
| R169 | A scheduler can detect failure from an exit code | ✅ | `scripts/probe.mjs <url>` checks `/api/health/ready` and `/api/version` with a 5-second timeout, prints one JSON object and exits 1 with the failing check | Live drill: exit 0 and `ready: true` against a healthy production-mode server |
| R170 | Players and staff can see the current state | ✅ | `GET /api/status` and `GET /status` share `statusReport()`: database, migrations, content and backup checks, uptime, online, version and commit, migration state and last backup. Only the three hard checks make it `down`; a stale backup is `degraded`; no backup is reported honestly. Server-rendered, no script, 10-second cache, 60-second refresh | T-monitoring: check names, no-backup state, stale/fresh transitions, no script, hostile version escaped; T-api: the JSON shape and the HTML page |

### 6.12 Cosmetics store (M31)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R171 | The cosmetic catalog is validated at boot | ✅ | `server/content/cosmetics.ts` holds four slots and twelve items; `validateContent()` rejects a duplicate id, an unknown slot, a non-positive or non-integer price, a non-hex colour and a slot with no items | T-cosmetics: catalog validity, unique ids, every slot populated |
| R172 | A purchase is server-priced and transactional | ✅ | `buyCosmetic()` reads the price from the catalog, spends gold and inserts the ownership row in one transaction, keeps `price_paid` as a snapshot and writes `cosmetic.buy` to the audit log | T-cosmetics: gold deducted, ownership and audit recorded, second purchase refused, insufficient gold refused, unknown id refused |
| R173 | Ownership is account-wide and the look is per character | ✅ | `cosmetic_owned` is keyed by `(user_id, cosmetic_id)`; `cosmetic_equipped` is keyed by `(character_id, slot)`, so one cosmetic per slot and a second character on the account owns but does not wear it | T-cosmetics: second character owns without wearing, second outfit replaces the first, unequip clears the slot |
| R174 | A cosmetic never changes a stat | ✅ | The catalog has no stat field and the service touches no character stat; the test equips a full set and compares derived power, attack, defence and max HP | T-cosmetics: derived stats identical before and after |

### 6.13 Seasonal cosmetic pass (M32)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R175 | A season is a fixed window and its id comes from the clock | ✅ | `server/content/pass.ts`: 28 days from the arena epoch (2026-01-05), `passSeasonId`, `passSeasonWindow`, `passSeasonDaysLeft`; nothing stores a season id | T-pass: epoch and boundary days map to `s1`/`s2`, window bounds, days left |
| R176 | Progress is counted once per telemetry row, inside the season only | ✅ | `season_progress` keeps `points` and `last_event_id`; a read counts rows above that id within the window, weights come from `PASS_POINTS`, unknown events are worth 0 and a UTC day stops at 400 points | T-pass: five events give their weight, a repeat read adds nothing, a row before the window is ignored, points survive deleting the rows, 30 wins in one day stop at 400 and the next day opens a fresh cap |
| R177 | A tier is claimed once, needs the points, and grants a free cosmetic | ✅ | `claimPassTier()` refuses a locked tier (`tier_locked`), a second claim (`already_claimed`) and an unknown tier (`no_tier`); it writes `season_claim`, inserts `cosmetic_owned` with `price_paid = 0` and a `pass.claim` audit row | T-pass: locked claim refused, gold unchanged, ownership at price 0, audit row, repeat claim refused, reward equippable; T-api: locked and forged claims refused |
| R178 | The pass changes no stat and sells nothing | ✅ | The reward path touches no character stat; `buyCosmetic()` answers `not_for_sale` for any non-store item; validation rejects a pass item with a price or a tier that grants a store item | T-cosmetics: a pass reward cannot be bought and gold is unchanged; T-pass: every reward is `source: 'pass'` with price 0 |

### 6.14 Player housing (M33)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R179 | A house is bought once for its catalog price | ✅ | `buyHouse()` reads the type from the catalog, refuses a second house (`already_owned`) and an unaffordable one (`insufficient_gold`), spends gold and writes the row and a `house.buy` audit row in one transaction | T-housing: price deducted, audit row, second purchase refused with gold unchanged, unknown type and poor character refused |
| R180 | The house type sets the decoration slots and the chest size | ✅ | Content: 3/5/6 slots and 10/20/30 stacks; the service refuses a slot above the type count (`bad_slot`); the schema caps slots at 12 | T-housing: slots and capacity reported, slot 4 refused in a 3-slot house; T-schema: `0018` tables and checks |
| R181 | Furniture is owned, placed once per slot and removable | ✅ | `buyFurniture()` adds a count, `placeFurniture()` needs an owned unplaced piece and a free slot, `removeFurniture()` returns it; each action writes an audit row | T-housing: buy and place, taken slot, unowned piece, no spare copy, remove and replace |
| R182 | The chest moves whole instances, has a limit and is private | ✅ | `storeItem()` takes a non-equipped, non-listed row and keeps its id and JSON; `takeItem()` puts the same row back; the limit is the type's stack count; every query is scoped to the character | T-housing: same instance back, equipped and listed refused, limit reached, another character refused |
| R183 | A visit is read-only and a house changes no stat | ✅ | `visitHouse()` returns the owner, type, placed pieces and chest usage only; no housing code touches a stat | T-housing: visit shape and no chest names, unknown name and homeless owner refused, derived stats identical |

### 6.15 Cross-server bosses (M34)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R184 | The cross-boss catalog is valid and every door is unique | ✅ | `server/content/crossboss.ts`: three bosses, two or three worlds each, shared health, respawn and reward tiers; `validateContent()` rejects an unknown boss, a door in the wrong world, a location boss or world-boss door, a shared door and a bad tier | T-crossboss: catalog validity, three bosses and nine unique doors; T-content: the same validation |
| R185 | One instance answers at every rendezvous | ✅ | `ensureCrossBoss()` creates one `world_bosses` row under the cross boss id; `worldBossAtLocation()` checks cross doors after world-boss doors and returns the same row | T-crossboss: every door returns one row, one health pool and `cross: true`; one row exists in the table |
| R186 | Damage from several worlds lowers one pool and stays attributed | ✅ | `recordContribution()` writes `boss_damage.world_id` on the first blow and never overwrites it; `crossBossBoard()` groups damage by world | T-crossboss: two worlds share one pool, the shares are 60/40, a later trip does not move the first world's damage, and the view reports the reader's part and the top fighters with their worlds |
| R187 | A kill pays every world and the respawn is shared | ✅ | `finishWorldBoss()` and `settleWorldBoss()` resolve a cross definition as well as a world boss; the kill announcement names the worlds that struck the instance | T-crossboss: both contributors are paid, the higher tier pays more, a dead instance cannot be joined, the timer resets the pool and clears the board; T-api: the board, a refused join, a real join at a door and the cross boss kind |
| R188 | Only the owner names the house, and the name is bounded | ✅ | `renameHouse()` needs a house, trims and collapses whitespace, refuses an empty or over-40 name, writes `house.rename` and returns the view; a character without a house gets `no_house`. The schema caps the column at 40 | T-housing: owner rename, visitor sees the name, a homeless character and a blank or long name refused, whitespace cleaned; T-schema: the 40-character check; T-api: `no_house` and a long name refused |
| R189 | A visitor leaves one short note and the owner sees who visited | ✅ | `signGuestbook()` needs a real owner, refuses the owner's own book (`own_guestbook`), cleans control characters and whitespace, caps the note at 160 and upserts one row per visitor; `houseFor()` and `visitHouse()` return the newest 25 notes and the total | T-housing: a note appears for the owner, a second note replaces the first, own book, unknown owner, homeless visitor and a bad note refused, audit row written; T-schema: note bounds, one row per visitor, cascade |
| R190 | The guestbook is public and read-only for everyone else | ✅ | The visit view returns the notes and the count with the room; no route edits or deletes another character's note, and the owner cannot sign their own book | T-housing: visitor reads the book, owner sees the visitor name and note; T-api: a note to an unknown owner answers `404 no_character` |

### 6.16 World cadence (M35)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R191 | Every world has one window, six weeks apart | ✅ | `server/content/cadence.ts`: `CADENCE_DAYS = 42`, an epoch and one window number per world; a window's date is `epoch + window × 42 days`. `validateContent()` rejects a missing or doubled window, a shared or skipped window number, an unknown world, a bad epoch and a headline outside 1–80 characters | T-cadence: catalog validity, one window per world, consecutive steps, the epoch owning the newest world; T-content: the same validation |
| R192 | A world before its window refuses entry and keeps local travel | ✅ | `travel()` calls `assertWorldOpen()` for a move into another world and answers `403 world_closed` with the date and the wait; a move inside the current world is untouched | T-cadence: a held world refuses the door with the date, a character inside still travels locally, the reset lets the world in; T-api: the calendar reports every world open |
| R193 | The calendar reports every window and the next one | ✅ | `cadenceView()` returns each window with its date, state, reason, the open count and the next window on the grid; `GET /api/cadence` serves it and the map's **World calendar** panel reads it | T-cadence: the view, the date order, the next window on the grid and the next release; T-api: `GET /api/cadence` shape |
| R194 | Operator actions are admin-only, audited and change no stat | ✅ | `openWorldNow()`, `holdWorld()` and `resetWorldWindow()` are admin routes with rate limits; a hold is 1–720 hours and a refused action writes nothing; each action writes `world.open_early`, `world.hold` or `world.window_reset` | T-cadence: open now, hold and reset, the audit rows, a bad world and a bad hold refused, derived stats identical |

### 6.17 The Glass Coast content (M35)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R195 | The new world is complete and reachable | ✅ | `server/content/worlds.ts`: tier 2, power gate 300, hub **Mirror Harbour** and five locations, a **Door of Glass** from Nexus Plaza with a toll and a free return door, one quest giver and one boss location with no exit of its own; `validateContent()` keeps every exit, resource, NPC and boss resolvable | T-content: the catalog validates, every location offers an activity and every exit resolves; T-cadence: the world owns window 1; T-api: the calendar names it |
| R196 | The world has a climax with its own loot | ✅ | **The Wreckmaster**, a level-15 boss with three phases and one telegraphed hit, in **The Wrecker’s Trench**; it drops the **Wrecker Hook** (tier-3 weapon) and **Ledger Lantern** (tier-3 relic), with Star Metal and Aether Dust, the relic and dust guaranteed. Balance probe (re-measured in M38 through the real combat engine): 33 rounds and 3 draughts for a geared level 15 at 4400 health, third phase in 100% of runs; health is now 2150 and the same character sees 14 rounds | T-content: location, boss, item and loot validation; browser drill: all three phase names, victory loot and a defeat at half health; probe numbers recorded in the report |
| R197 | A claim clears the list and unlocks the follow-up | ✅ | `activeQuestViews()` leaves claimed quests out of the in-progress list, and `availableQuests()`/`acceptQuest()` unlock **The Wreckmaster’s Hoard** only once **Lights for the Ledger** is claimed; the starter quest is one-time, because a repeatable quest deletes its row on claim and could never satisfy the check | T-quests: the lock before, the claim, the empty active list, the counts, the unlocked offer and a fresh boss quest; T-api and browser drill: the offer, the accept and the turn-in |

### 6.18 Release rehearsal (M36)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R198 | One command runs the production path | ✅ | `scripts/rehearse.mjs`: build and manifest, production boot on a temporary database, deploy gate, public endpoints, metrics token, smoke suite, backup and restore, migration status; fifteen checks, non-zero exit on failure | `npm run rehearse` 15/15; smoke 38 checks |
| R199 | The rehearsal proves the artifact and leaves no trace | ✅ | the server reports the manifest commit through `/api/version` and `release -- --verify` accepts it; the database, backup directory and build output live in a temporary directory removed at the end; no provider is called | R198 run: `release --verify` passed, the backup restored two users and two characters, no file outside the temporary directory was written |
| R200 | Config gates hold in production mode | ✅ | a short `METRICS_TOKEN` refuses to boot, `/metrics` answers 401 without the token and 200 with it, and `/api/status` reports the migration set and is not down | R198 run; T-infra and T-monitoring for the config and scrape rules |

### 6.19 The Bell Orchard, the release after The Glass Coast (M37)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R201 | One small world with a hub, a field, a dungeon and a boss room | ✅ | `content/worlds.ts`: `bell-orchard`, tier 2, gate 340, four locations (`orchard-yard`, `the-rows`, `bell-vault`, `graft-heart`), a Door of Bells from the plaza and a return door | T-content counts 13 worlds; every location offers something to do |
| R202 | The world has its own window and the calendar names a next release again | ✅ | `content/cadence.ts`: window `2`, one six-week step after The Glass Coast; the world refuses entry until 3 Feb 2027 and the calendar names it once The Glass Coast opens | T-cadence: consecutive windows, the next release named, 42 days between the two; T-api: `/api/cadence` lists both closed worlds and the named release |
| R203 | A boss with phases, telegraphs and guaranteed loot, plus two enemies | ✅ | `content/enemies.ts`: `graft-mother` (level 17, three phases; guaranteed **Grafting Lancet**, a tier-3 weapon, and a 35% **Hollow Bell**, a tier-3 relic, that drop nowhere else) and `orchard-wight` and `bell-borer` in the rows. Numbers checked with `npm run balance -- graft-mother` and `npm run balance:band`: at 2600 health a level-15 character in common gear wins 39% in 22 rounds and in rare gear 100% in 20, a level-17 character in rare tier-3 gear wins 100% in 15, and the last phase appears in 94–100% of fights | T-content content validation; combat covers boss phases |

### 6.20 Boss balance (M38)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R204 | A boss is measured through the real engine, not a copy of its numbers | ✅ | `scripts/balance.mjs` builds throwaway characters in a temporary database, gives them gear for their level and five draughts, starts the real encounter and plays turns through `performAction()`. It reports rounds, damage taken, lowest health, last-phase rate and a verdict against the band | `npm run balance -- graft-mother 100` and `npm run balance:band`; the output is recorded in the M38 report |
| R205 | Every boss a tier-2 character meets sits inside the band | ✅ | band: 12–20 rounds, 70%+ wins for a prepared character at the boss's level, last phase in 70%+ fights. Health changed on five bosses (Ashen King 2300→1100, Orochi Echo 3800→2400, Wreckmaster 4400→2150, Skyline Harbinger 5400→2800, Graft-Mother 1850→2600); The Rootmother was already inside at 1250 | `npm run balance:band`: 6/6 inside, exit 0 |
| R206 | The unmeasured M35 claim is corrected, not deleted | ✅ | R196 and `MILESTONE-21-REPORT.md` now record the re-measured Wreckmaster numbers (33 rounds at 4400 health, not 17) and the M38 change; the old sentence is replaced by what the probe saw | the M38 probe output; no test covers prose, so the check is the recorded run |

### 6.21 Endgame boss balance (M39)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R207 | The probe can build a character for the late worlds | ✅ | `scripts/balance.mjs`: tier-4 and tier-5 kit tables, the best piece per slot whose `minLevel` the level meets, the stronger of two same-tier weapons, and a guard that stops a run on a piece above the level. The guard caught the old tier-3 band at level 11, which needed level 14 | `npm run balance:band` prints each player's health and attack; a kit above the level throws and ends the run |
| R208 | Every solo boss up to level 35 sits inside the band | ✅ | band: 12–20 rounds, 70%+ wins for a prepared character at the boss's level, last phase in 70%+ fights. Health changed on four bosses (Cradle Core 7200→2500, Ninefold Abbot 12000→5500, Lantern Warden 16000→3500, Moonfall Oni 20000→4300); the six tier-2 bosses kept their M38 numbers | `npm run balance:band`: 10/10 inside, exit 0 |
| R209 | The fights outside the band are named, not hidden | ✅ | the sweep skips The Spire Tyrant and The Drowned Choir because a raid needs four ready players, and stops at level 35 because the item table has no tier-5 armour for The Unnameable (40) and The Eternity Sovereign (50); a live shared world boss at the same lair is parked so the probe reports the location boss | the sweep prints both `skipped … raid boss for four players` lines; the M39 report records both limits |

### 6.22 Tier-5 armour and the last two bosses (M40)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R210 | A level-40 and level-50 character can wear a full tier-5 set | ✅ | `server/content/items.ts`: **Eternity Regalia**, five tier-5 pieces at level 35 (plate 62 defense, halo 38, greaves 42, gauntlets 26, sabatons 30) with set tiers at 2, 4 and 5 pieces; boot validation counts the five members against `pieceCount` | T-content: `validateContent()` reports zero errors and the set has enough pieces; T-items: the set bonus adds its defense, health and attack on top of the pieces |
| R211 | The set is reachable before the fights it was measured in | ✅ | the two endgame bosses drop the pieces (Unnameable: plate, halo; Sovereign: greaves, gauntlets, sabatons) and the Void Choir vendor stocks all five at reputation 0–300; the vendor refuses an item above the buyer's level, so the set opens at 35 | T-content: every loot template and vendor stock id exists; the vendor calls `minLevel` before the gold check |
| R212 | Every solo boss in the game sits inside the band | ✅ | band: 12–20 rounds, 70%+ wins for a prepared character at the boss's level, last phase in 70%+ fights. The probe now picks a weapon by element as well as strength, and the sweep covers up to level 50: health changed on Moonfall Oni 4300→6600, The Unnameable 32000→6500 and The Eternity Sovereign 60000→5700 | `npm run balance:band`: 12/12 inside, exit 0 (two runs); `npm run balance -- the-unnameable 20` recorded in the M40 report |

### 6.23 Raid balance band (M41)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R213 | A raid boss is measured with four players, not one | ✅ | `scripts/balance.mjs`: four characters of the raid's level in the best kit each can wear, a party formed with `createParty` / `joinParty` / `setReady`, the leader opening the raid with `startRaid()`, and turns played in party order through `performAction()`. One round is one pass over the group, so the band keeps its meaning | `npm run balance -- spire-tyrant 4` prints both party profiles inside the band; a member who falls stops acting and the attempt ends when nobody can act |
| R214 | Both raid bosses sit inside the band, and every solo verdict is unchanged | ✅ | band: 12–20 rounds, 70%+ wins, last phase in 70%+ fights. Health changed on two bosses (The Spire Tyrant 21000→4000, a 10,000 pool for four; The Drowned Choir 30000→5000, a 12,500 pool). Attack, defense, mechanics, loot and lockouts did not change | `npm run balance:band`: 14/14 inside, exit 0; `tests/raid.test.ts` asserts the new party pools of 10,000 and 12,500 |
| R215 | The probe reports a raid the way a player meets it | ✅ | each attempt clears the shared fight, the per-character encounters and the weekly lockout rows, and returns fallen members to the raid door at full health with fresh draughts, so twenty attempts are twenty independent fights; the raid line prints the party size, level, kit and per-member damage taken | the sweep prints one `raid lvl …` line per raid with `4× lvl …` and per-member damage; the M41 report records both runs |

R209 and the level-35 note in `MILESTONE-25-REPORT.md` are superseded here: the sweep now reaches level 50 (M40) and measures both raids (M41).

### 6.24 Tier-4 legs and hands (M42)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R216 | A character from level 24 to 34 wears a full tier-4 set | ✅ | `server/content/items.ts`: **Void Leggings** (legs, 34 defense) and **Void Gauntlets** (hands, 20 defense), tier 4 at level 24, in the Void Mantle family. The set keeps its three-piece request and its two bonus steps, so a character picks the best three of five | T-content: boot validation passes and the set still has at least its piece count; T-items covers set bonuses |
| R217 | Most bosses keep their verdict when the kit improves | ✅ | the Cradle Core boss drops both pieces (18% each) and the Void Choir vendor stocks both at reputation 150; `scripts/balance.mjs` adds both to `KITS[4]`, so every boss from level 24 up is measured in the better kit. No boss health changed | `npm run balance:band`: 14/14 inside the band in two runs, exit 0; the M42 report records both runs |

### 6.25 Shared-boss band (M43)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R218 | The probe measures a shared boss by damage contribution, not by rounds and wins | ✅ | `scripts/balance.mjs`: `sharedBosses()` walks `WORLD_BOSSES` and `CROSS_BOSSES`, places a prepared character at the first door at the boss's level in the best wearable kit with five draughts, resets the pool and the contribution board, and plays real turns through `performAction()` for at most 20 rounds or until the character falls. The contribution is the row the server credited in `boss_damage`, so the probe reads the same number a payout would | `npm run balance -- wb-unnameable 5` prints one `shared lvl …` line with pool, player health and attack, rounds, damage, share, players to clear and a verdict; `npm run balance:band` prints six of them, one per world and cross boss |
| R219 | Every shared pool sits inside a band, and reward steps stay reachable | ✅ | band: 8–14% of the pool per prepared character in one life, so 8–13 characters clear it. Pools cut: The Rootmother 26,000→15,000, The Ninefold Abbot 240,000→70,000, The Unnameable 600,000→72,000, The Ember Crown 80,000→12,000, The Ninefold Echo 260,000→84,000, The Unwritten 900,000→80,000. Every `minDamage` step kept its share of the pool, so a tier-2 contributor is still paid for about a tenth of the pool | `npm run balance:band`: 20/20 inside the band (12 solo, 2 raids, 6 shared) in two runs, exit 0; `npm run balance -- xb-ninefold-echo 5` and the other five ids print a verdict |

### 6.26 Band gate (M44)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R220 | A boss outside the band fails the command | ✅ | `scripts/balance.mjs`: after the summary, every failing row prints `Outside the band: <name> — <reason>` with its win rate, rounds, last phase or pool share, and the run sets `process.exitCode = 1`. A skipped encounter prints `Unmeasured: …` and also fails, so nothing leaves the sweep quietly | the full sweep exits 0 with `20/20 bosses inside the band`; with The Eternity Sovereign raised from 5,700 to 20,000 health the same command prints `Outside the band: The Eternity Sovereign — long, too hard, last phase rare (0% wins, 35 rounds, last phase 0%)` and exits 1, and the value is restored |
| R221 | CI runs the band, so it cannot drift silently | ✅ | `.github/workflows/ci.yml` runs `npm run balance:band` after `npm test` and before the build; `npm run verify` (typecheck, lint, tests, band) carries the same check for a local run, so the local gate and CI are one set | the workflow file lists the step; the local `npm run verify` script ends with the band. `npm run balance:band` records the run time in the M44 report |

### 6.27 A reproducible band (M45)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R222 | The same seed and fight count replay the same sweep | ✅ | `scripts/balance.mjs`: a Mulberry32 generator replaces `Math.random` before any engine module loads, and every roll in the game reads it (`core.ts`, loot, affixes, character creation). `--seed <n>` picks a sequence and the default is 1; the sweep prints `seed 1 · 20 fights per encounter …`. The probe sets `LOG_LEVEL=warn`, so no timestamped engine line splits two runs | two sweeps at the default seed `diff` empty — byte-identical output, `20/20 bosses inside the band`, exit 0 both times. Seed 7 moves the numbers (Moonfall Oni last phase 95% → 90%) and still reads 20/20 |
| R223 | CI proves the sweep repeats before it trusts it | ✅ | `.github/workflows/ci.yml`: the balance step runs `npm run balance:band` twice under `set -o pipefail`, keeps the first log and `diff`s the second against it, so a difference fails the build and a failing band is never hidden by the pipe | the workflow lists the two runs and the `diff`; the same command run locally prints no difference. Seeds 1, 7, 13, 42 and 99 each read `20/20 bosses inside the band` |

### 6.28 Margin for the tightest encounters (M46)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R224 | A shared boss does not sit on its band floor | ✅ | `server/content/crossboss.ts`: The Ninefold Echo pool 84,000 → 76,000 and its reward steps 8,100/25,000 → 7,300/22,500, keeping the same share of the pool, so one prepared character takes 11% instead of 8%. It stays larger than the single-world Ninefold Abbot at 70,000 | `npm run balance:band -- --seed 1` (and seeds 7, 13, 42, 99) prints `11% of the pool` for the cross boss, three points above the floor; every seed reads 20/20 |
| R225 | A raid does not sit on an edge, and the reason is recorded | ✅ | `server/content/raids.ts`: the Spire Tyrant's Floor Collapse 18% → 14% and Last Bell 25% → 18% of maximum health, with the descriptions updated; `server/content/enemies.ts`: its health 4,000 → 4,400 (an 11,000 pool) to keep the fight off the round floor. Attack stayed 108: cutting it to 96 and 84 moved the weakest member only to 10–13%, because `applyRaidMechanics()` takes a share of maximum health for a quake | five seeds: 14–15 rounds, weakest member 16–21%, 100% wins, 20/20 inside the band; `tests/raid.test.ts` asserts the 11,000 pool |

### 6.29 Two seeds in the gate (M47)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R226 | CI fails when an encounter leaves the band at either seed | ✅ | `.github/workflows/ci.yml`: the balance step runs `npm run balance:band` twice under `set -o pipefail`, `diff`s the logs (reproducibility), then runs `npm run balance:band -- --seed 7`, so a verdict that only holds on seed 1 fails the build. `npm run balance:seeds` runs seed 1 and seed 7 for a local check, and `npm run verify` ends with it | the CI block run locally: seed 1 exit 0 and two runs identical, seed 7 exit 0 with 20 `ok` lines; `npm run balance:seeds` exits 0 and prints two `20/20 bosses inside the band` lines |
| R227 | The report carries nothing that depends on the machine | ✅ | `scripts/balance.mjs` sets `LOG_LEVEL=error` instead of `warn`: a slow-query warning prints a duration and a timestamp, and that line broke the `diff` between two otherwise identical sweeps. Errors still print | three seed-1 runs in a row are byte-identical; the slow-query line that appeared on a busy machine is gone |

### 6.30 A second raid profile (M48)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R228 | The sweep shows where a raid stops being survivable | ✅ | `scripts/balance.mjs`: each raid runs a second profile with `makeRaidGroup(raid, boss, boss.level, 'common', 0)` — same level and party size, common kit, no draughts — printed as `common kit, no draughts` with wins, rounds, last phase, lowest member health and damage per round | seed 1: The Spire Tyrant `wins 0% · 10 rounds · last phase 20% · lowest 3%`, The Drowned Choir `wins 0% · 13 rounds · last phase 65% · lowest 1%`; seed 7: 25% and 70% last phase. `npm run balance -- spire-tyrant 6` prints both profiles in detail |
| R229 | An unprepared party cannot clear a raid without failing the build | ✅ | the unprepared line gets its own verdict, `stops here` below 70% wins and `clears without preparation` at 70% or above; the second prints `Unprepared party clears <name> at N% wins; the raid needs more pressure.` and sets exit 1. The band summary stays 20/20 because only the prepared rows are band rows | three seed-1 runs are byte-identical and exit 0, seed 7 exits 0, `npm run balance:seeds` exits 0; both raids read `stops here` at both seeds |

### 6.31 The client on a public URL (M49; the host moved to Firebase in M54)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R230 | The client is served from a public URL with its assets and deep links | ✅ (host moved) | `.github/workflows/deploy.yml` builds at `/` and publishes `dist/` with `FirebaseExtended/action-hosting-deploy@v0`, then runs `scripts/verify-pages.mjs` on `https://<project>.web.app/`; `firebase.json` rewrites an unknown path to the shell. M55 removed the separate client host: the server serves `dist/` from its own origin, so the page, the API and the socket share one URL | a production build served `/`, `/api/bootstrap` and a deep link at 200, and `probe`, `smoke` and `release -- --verify` passed against it; the Render service has not been created |
| R231 | A static host never breaks the client's API layer | ✅ | `web/src/env.ts` keeps the build's base path on same-origin calls (`/aotm/api/…`, `/aotm/ws`); `web/src/api.ts` parses a body only when it is JSON and otherwise reports the HTTP status | the live page asks `/aotm/api/bootstrap` (404, no server) and shows `Request failed (404)` instead of a parse error; the container build at `/` is unchanged; 256 tests pass |

### 6.32 A Pages client can hold a session (M50)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R232 | A client on another site reaches the API and the socket with credentials | ✅ | `server/origins.ts` holds one allow-list (`CROSS_SITE_ORIGINS`); `server/http.ts` answers `Access-Control-Allow-Origin: <origin>` with `Access-Control-Allow-Credentials: true` and a `204` preflight; `server/hub.ts` and `server/gateway.ts` refuse an upgrade from any other origin | `tests/cors.test.ts`: allowed origin gets preflight `204`, CORS headers and socket `101`; a stranger gets `403` on the preflight, the write and the socket |
| R233 | The session cookie keeps its protection | ✅ | `HttpOnly` always; `SameSite=Lax` by default; `SameSite=None; Secure` only when `SESSION_COOKIE_SAMESITE=none` and `CROSS_SITE_ORIGINS` is set. With `None`, a write that carries no `Origin` is refused, so the allow-list replaces the browser guard | `tests/cors.test.ts`: cookie flags per mode, a no-`Origin` write gets `403` only in the cross-site shape, and the default shape still accepts it; `tests/infra.test.ts` rejects `SameSite=None` without a list and both bad-origin shapes |
| R234 | A bad cross-site configuration stops the boot | ✅ | `server/config.ts` validates bare `https` origins (no path, query, credentials, trailing slash) and refuses `SameSite=None` with an empty list; `configWarnings` names a list with a `Lax` cookie and `None` outside production | `tests/infra.test.ts`: `bare origin`, `not a URL`, `must use https in production`, `needs CROSS_SITE_ORIGINS`, and both warnings |

### 6.33 One-click backend config (M51, withdrawn in M53)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R235 | The world can be started from one config file, with a database and HTTPS | ✅ | [`render.yaml`](render.yaml): one free web service, Node 24, build and start command, `/api/health/ready`, and `DATABASE_URL` asked for in the dashboard | `tests/render-config.test.ts` in `npm test`; a production boot on embedded Postgres printed `server_ready` with `"dbKind":"postgres"` |

### 6.34 Supabase + one Render web service (M55; the M52 Cloudflare path is removed)

| # | Requirement | Status | Implementation | Test |
|---|---|---|---|---|
| R236 | The game server runs as one process that also serves the client | ✅ | `render.yaml` (free web service, `NODE_VERSION=24`, `npm start`, health check) and `server/index.ts`, which serves `/api`, `/ws` and `dist/` on one origin. No Cloudflare file remains | a production boot against a real Postgres cluster: migrations `0010`–`0021` applied, `server_ready` reported `"db":"ok"` and `"dbKind":"postgres"`, `probe` and `smoke` passed |
| R237 | The database is Supabase Postgres over TLS | ✅ | `DATABASE_URL` is a Worker secret (session pooler, port 5432, `?sslmode=require`); `server/config.ts` warns when a `supabase.co`/`neon.tech` host has no `sslmode`; the Supabase project is Postgres 17.12 in `us-east-2` (`ACTIVE_HEALTHY`) | `pg` 8 with `sslmode=require` gives `ssl: {}`, without it `ssl: false`; `tests/infra.test.ts` covers the warning and its two silent cases. Live since 2026-12-10: `probe`, `smoke` and `release -- --verify` passed against `aotm.onrender.com` on commit `d48519a`, and `dbKind` was `postgres`; `server/pg-worker.mjs` keeps that pooler connection encrypted and skips system-CA verification because the pooler chain is not in the Node CA store |

## 7. Known limitations recorded at MVP

- One authoritative game process. M25 adds a bounded Postgres primary pool and optional replica
reads; M26 moves sockets to gateway shards and fans out over Redis, but game state and the
synchronous repository bridge are not sharded. Two game processes would diverge.
- Live events are cached in the game process and rebuilt on write. M26's gateway fan-out does not
change that: editing events from a second game process is still unsupported until the cache
publishes invalidations.
- The gateway links to the game process over plain HTTP with a shared `INTERNAL_TOKEN`; deploy it on
a private network or behind TLS, and treat the token as a secret.
- Redis pub/sub is at-most-once: a reconnecting gateway can miss a frame and clients converge on
their next state read. The test suite uses a fake RESP2 Redis, not a real Redis cluster.
- Bans are account-level only (no IP ban, appeal or moderation queue), and no admin action can delete
an account or a character; removal stays a deliberate database operation.
- Combat is turn-based; raid mechanics are health-threshold scripts, not real-time action mechanics.
- Cross-server bosses share one pool across worlds and gateway shards, but the game state is still
  one authoritative process. There is no second game database, no cross-realm transfer and no
  scheduled window: a boss is available until killed and returns on its respawn timer. Damage is
  credited to the world of a character's first blow on that instance, not weighted again on later
  trips, the per-world board is a report, not a payout modifier, and live-event gold multipliers
  use the instance's home world rather than each contributor's world.
- Mail, world events, achievements and leaderboard snapshots have storage only; nothing reads
  them. Parties, friends and guilds are the exception: they are served and displayed in their own
  panels.
- Guilds are joined by invitation only: there is no directory, name search or cross-world listing,
  and a guild is not tied to the world it was founded in. Ranks are the fixed leader/officer/member/
  recruit set; permissions are content, not configurable per guild. There is no guild chat channel,
  guild leaderboard scope or guild-versus-guild content yet (M22).
- A raid has one boss encounter rather than a multi-room trash-and-boss dungeon. Mechanics are
  threshold scripts (`quake`, `fortify`, `mend`), not interruptible casts or positional play; a
  quake is clamped so it cannot reduce a participant below 1 hp. A raid requires exactly four
  characters and every member ready; there is no flexible-size or cross-world raid group. The
  lockout is per character per raid per Monday-to-Monday week, with no bonus loot for a first clear
  and no separate raid difficulty tiers.
- The arena has no spectator mode, rating decay for inactivity or cross-server ladder. Live queues
  need both fighters online; a 5-second sweep resolves turn deadlines, so a timeout can take up to
  five seconds longer than the 45-second timer. Season purses are credited lazily on the first
  arena read after the season ends, not by a scheduled job.   Defense results are credited directly
  to gold and XP (the arena does not use the unimplemented mail claim flow). The PvP resolver uses
  direct-damage arts, heals and statuses, but not ability combos or mastery scaling.
- The arena ladder and a fighter's bout history are read a page at a time. The arena view carries
  the newest fifty ranks and the newest twenty bouts with the total beside them;
  `GET /api/arena/ladder?before=` and `GET /api/arena/history?before=` walk older entries. The ladder
  cursor is a rating, a peak and a character id, the history cursor is a finish time and a bout id, so
  an equal rating or an equal finish moment can neither hide a row nor repeat one. A rated fighter
  always carries a `standing` row, so a rank below the newest page is still shown and still reachable
  by paging. Both reads are `no-store`; the ladder is public and the history is limited per character.
  No schema change was needed.
- The contribution board of a shared boss is read a page at a time. The rift view and the side card
  carry the newest ten places with the total beside them; `GET /api/boss/board?instance=&before=`
  walks lower, ordered by damage and then by character id, so an equal damage total can neither hide a
  fighter nor show one twice. The   reader's own row travels as `standing`, so a place below the tenth
  is visible without paging and reachable by paging. The board was already public to every player at a
  door, so paging adds reach, not visibility; the read is `no-store` and limited per character. No
  schema change was needed.
- A house guestbook is read a page at a time. The house view and the visit view carry the newest
  twenty-five notes with the total beside them; `GET /api/house/visit/:name/guestbook?before=` walks
  older notes, ordered by signing time and then by note id, so a shared signing moment can neither
  hide a note nor repeat one. Signing, one note per visitor, replacing a note, and the owner and
  visitor visibility stay as before; the read is `no-store`. No schema change was needed.
- Faction wars count solo and shared PvE kills, world-boss kills and supplied gold; arena wins do
  not contribute because the arena has its own ladder and anti-farm rules. Group contribution is
  flat per participant by enemy level, not weighted by damage share. Supply can be sent from any
  location, and the 500-point per-window cap is the only anti-funnel limit. All eight faction worlds
  share one six-hour daily window, a tie is broken by faction id, and ownership persists until
  another settled window claims it — there is no upkeep, siege timer or territory loss for
  inactivity. A character cannot change faction through the UI; the contribution upsert still
  follows the current oath so the development path is consistent. Quartermasters exist as a panel
  service, not a physically placed NPC in the world.
- The guild mission campaign is five fixed missions with no weekly reset or choice. Mission progress
  from a kill is committed inside the combat transaction and appears on the next read or refresh;
  roster, vault and upgrade changes are pushed live as a `guild` frame.
- The vault stores one row per deposited stack (identical items do not merge), and treasury gold can
  only be spent on upgrades: there is no leader withdrawal, guild vendor or payout.
- `POST /api/party/join` still distinguishes an unknown party id (404) from a full or closed one
  (409). Party ids are UUIDs and unusable ones are no longer listed, so this is not a practical
  enumeration path, but it is stated rather than hidden.
- Sent friend requests are neither listed nor cancellable yet. That is deliberate: listing them
  would restore the name-existence oracle the generic acknowledgement removes. A block endpoint is
  also missing; blocked pairs are honoured (new requests are ignored) but can only be created
  directly in the database for now.
- Shared encounters are cooperative but not simultaneous: each member resolves their own exchange
  with the group's enemy on their own turn, and the enemy's retaliation lands on the acting member.
  There is no turn queue, no aggro table and no mid-fight join limit beyond the party's size. The
  enemy's hit points, statuses, phase and telegraph are shared, and the killing blow pays everyone
  who was in the fight.
- Party experience is paid only to the characters in the shared encounter, not to members standing
  elsewhere in the world. That keeps an alt parked at the entrance from farming a group's kills.
- A need/greed roll has no notification job: a roll that nobody finishes voting on is settled by the
  next read after five minutes, with the votes cast (silence counts as a pass). An awarded item is
  delivered to an offline winner's inventory; there is no mail fallback and no unclaimed-item tray.
- Invitations are world-scoped and expire after ten minutes. There is no cross-world invitation, no
  invitation listing for a party's leader (only the invitee sees it), and no way to cancel one beyond
  letting it lapse.
- Roster and friend events go only to the characters they concern. A change to the open-party
  listing is announced to everyone in that world instead, because the listing is already readable by
  anyone standing there: the frame says "re-read the listing" and carries no roster or party id, so
  it discloses only that the public listing changed.
- Guild rankings are not representable yet: leaderboard entries are character rows, so a guild
  board waits for its own storage in the guild milestone.
- Art is generated illustration + procedural SVG; no animated character sprites (CSS FX
  provides motion).
- Prestige exists in data model but has no UI until the level-50 content pass.
