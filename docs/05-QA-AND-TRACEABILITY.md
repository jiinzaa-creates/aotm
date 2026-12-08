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
| R33 | Parties / guilds / PvP / raids | 🟡 | parties, group play, friend requests, guilds and the PvP arena shipped (§6–§6.1); raids remain in roadmap M23 | T-social, T-party, T-loot, T-guild, T-arena, T-schema, build |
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
| R55 | Automated test infrastructure | ✅ | `node:test` suites + isolated test runner | 123 tests passing |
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

## 7. Known limitations recorded at MVP

- Single server node (SQLite writer). Correctness over horizontal scale until M25/M26.
- Combat is turn-based; no real-time raid mechanics.
- Mail, world events, achievements and leaderboard snapshots have storage only; nothing reads
  them. Parties, friends and guilds are the exception: they are served and displayed in their own
  panels.
- Guilds are joined by invitation only: there is no directory, name search or cross-world listing,
  and a guild is not tied to the world it was founded in. Ranks are the fixed leader/officer/member/
  recruit set; permissions are content, not configurable per guild. There is no guild chat channel,
  guild leaderboard scope or guild-versus-guild content yet (M22).
- The arena has no spectator mode, rating decay for inactivity or cross-server ladder. Live queues
  need both fighters online; a 5-second sweep resolves turn deadlines, so a timeout can take up to
  five seconds longer than the 45-second timer. Season purses are credited lazily on the first
  arena read after the season ends, not by a scheduled job.   Defense results are credited directly
  to gold and XP (the arena does not use the unimplemented mail claim flow). The PvP resolver uses
  direct-damage arts, heals and statuses, but not ability combos or mastery scaling.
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
