# AGE OF THE MULTIVERSE — Roadmap, Milestones & MVP

Each milestone is independently testable, ships with acceptance criteria, and ends with a
report (implemented / files / tests / results / limitations / next). Status reflects
reality in the repository, not intent.

Legend: ✅ shipped · 🟡 partial · ⬜ planned

---

## MVP (M1–M9) — "Playable persistent world"

The MVP is a complete loop: **create a character → explore → fight → loot → level →
learn abilities → travel worlds → fight a shared boss with other players → trade on the
market → come back tomorrow with everything intact.** If any of those verbs is fake, the
MVP is not done.

| # | Milestone | Status | Acceptance criteria |
|---|-----------|--------|---------------------|
| 1 | Technical foundation | ✅ | dev server boots one command; SQLite persists across restart; `/api/health` reports db + content versions; typecheck and tests run |
| 2 | Accounts & sessions | ✅ | register/login/logout; scrypt hashes; HttpOnly sessions; rate-limited auth; CSRF same-origin guard |
| 3 | Character creation | ✅ | 14 species, 8 backgrounds, 10 origins, 10 attributes, server-only rare rolls; validation; uniqueness; one transaction |
| 4 | Character persistence | ✅ | stats/inventory/location survive reload, logout, and server restart |
| 5 | Core progression | ✅ | XP curve, level-ups grant points, derived stats recalc, power rating, leaderboard ordering |
| 6 | Ability system | ✅ | data-driven abilities, trainers, mastery from use, cooldowns, cost/requirement checks, combo hooks |
| 7 | Combat engine | ✅ | turn-based server-authoritative rounds, statuses, elements, crits, enemy archetypes, boss phases + telegraphs, persisted encounter, defeat penalty |
| 8 | Exploration | ✅ | location graph, travel costs/gates, scout/hidden discovery, gather, random encounters, dungeons |
| 9 | World architecture | ✅ | 13 worlds with portals, unlock requirements, hazards; adding a world = adding a data record |
| 10 | Quests | ✅ | kill/gather/visit/boss objectives, acceptance, progress, turn-in rewards, reputation, repeatables |
| 11 | Inventory & equipment | ✅ | slots, equip/unequip, rarity affixes, upgrades, tooltips, sell, capacity |
| 12 | Loot | ✅ | weighted rarity roll, archetype/boss tables, guaranteed boss drops, no client-side rolls |
| 13 | NPCs & enemies | ✅ | trainers, merchants, quest givers, 6 AI archetypes, boss mechanics |
| 14 | Multiplayer comms | ✅ | live presence per world/location, global/local/party chat, private messages, kill feed |
| 15 | Shared world content | ✅ | server-wide world boss with global HP, contribution tracking, tiered rewards, respawn |
| 16 | Economy | ✅ | gold sinks (repair, enhance, trainers, 5% market tax), player market, audit log, salvage/craft |
| 17 | UI & graphics | ✅ | responsive MMORPG dashboard, 16 panels, world/location art, animated combat FX, mobile layout |
| 18 | Security & exploit tests | ✅ | authority tests, negative-gold tests, item-duplication test, rate-limit test, session tests |

**Beta (M19–M24) — ✅ complete**

| # | Milestone | Notes |
|---|-----------|-------|
| 19 | Parties & group play | ✅ party lifecycle, invitations, friend requests, the Party panel, cooperative shared encounters, three loot rules and party XP |
| 20 | Guilds | ✅ creation, ranks and permissions, invitations, a shared vault, five guild missions and two levelled upgrades |
| 21 | PvP & arenas | ✅ asynchronous defense teams first, then live queues; seasonal Elo ratings, five brackets, a season ladder and payouts, pair-history anti-farming and a daily rated-defense cap |
| 22 | Faction wars & territory | ✅ daily war windows over eight faction worlds, kill and gold contribution with caps, settlement into territory ownership, +10% experience and quartermaster discount for the holder, rank-gated faction vendors |
| 23 | Raids & dungeons v2 | ✅ four-player raids, weekly lockouts and health-threshold mechanic scripts |
| 24 | Content management tools | ✅ admin-only content studio: account roles, a validated live overlay over enemy, item, ability and raid balance fields, reset to authored values, before/after audit trail and restart persistence. Scope is read/list/update/reset of the tuning overlay; creating or retiring whole content entities remains a code-reviewed content change, so this is not full entity CRUD |

**Full launch (M25–M30) — 🟡 in progress**

| # | Milestone | Notes |
|---|-----------|-------|
| 25 | Postgres migration | ✅ SQLite/Postgres repository facade, a bounded primary pool, an optional replica pool for public leaderboard and arena-ladder reads, one Postgres baseline plus numbered follow-ups (`0011` at the time of writing), a migration CLI for both engines, and a real embedded-Postgres integration suite. The synchronous contract is preserved by a worker-owned pool. Remaining scale work is M26–M30 |
| 25b | Operator player management & live events | ✅ post-M25 operator pass: account search and detail, exact gold/XP/item grants, role changes, account bans that end sessions, forced sign-out, and scheduled XP/gold/drop events with world scoping and a player-facing banner. See [OPERATOR-TOOLS.md](OPERATOR-TOOLS.md) |
| 26 | Hub scale-out | ✅ a separate WebSocket gateway process, Redis pub/sub fan-out for world, character, all and kick frames, an internal token-guarded presence/message API and per-world gateway shards (close code 4003 for a wrong shard). Game state stays in one authoritative process. See [MILESTONE-11-REPORT.md](MILESTONE-11-REPORT.md) |
| 27 | Performance pass | ✅ query profiling with a bounded top-ten snapshot in `/api/metrics` and a throttled slow-query log (`SLOW_QUERY_MS`), gzip and validators on API payloads and static assets, a 24 kB budget test for `/api/state`, and the 200-socket gateway load test. See [MILESTONE-12-REPORT.md](MILESTONE-12-REPORT.md) |
| 28 | Security hardening | 🟡 CSP and security headers on every response, audited failed sign-ins, nine audit-log anomaly rules with an admin feed and a throttled log, and a reviewer brief. The external pentest itself is outstanding: no independent reviewer was available. See [MILESTONE-13-REPORT.md](MILESTONE-13-REPORT.md) and [PENTEST-SCOPE.md](PENTEST-SCOPE.md) |
| 29 | Closed beta | ✅ append-only telemetry over eight player milestones with a bounded property bag and no personal data, a seven-step onboarding funnel with per-step conversion, a balance sweep over levels, fights and the economy, an admin-only report at `GET /api/admin/beta` with a Control room tab and `npm run beta:report`, and a configurable retention window. See [MILESTONE-14-REPORT.md](MILESTONE-14-REPORT.md) |
| 30 | Production release | ✅ release identity and a deploy check (`GET /api/version`, `npm run release -- --verify`), CI workflow and container/compose files, verified SQLite backup plus a restore command, Prometheus scrape behind `METRICS_TOKEN`, an uptime probe, and a public status page at `/status` and `/api/status`. The container and pipeline are unverified here (no Docker daemon); the M28 external pentest is still outstanding. See [MILESTONE-15-REPORT.md](MILESTONE-15-REPORT.md) and [PRODUCTION-RUNBOOK.md](PRODUCTION-RUNBOOK.md) |

**Post-launch**

| # | Milestone | Notes |
|---|-----------|-------|
| 31 | Cosmetics store | ✅ account-wide ownership, per-character equip in four slots (outfit, mount, aura, frame), gold prices from a validated catalog, no stat effects. Real-money purchase is not included: no payment provider is configured. See [MILESTONE-16-REPORT.md](MILESTONE-16-REPORT.md) |
| 32 | Seasonal cosmetic pass | ✅ a free 28-day pass, aligned with the arena season epoch, that counts the fights, quests, levels and new worlds already in beta telemetry; six cosmetic tiers claimed once per account and granted with no gold and no stat effect. No paid track. See [MILESTONE-17-REPORT.md](MILESTONE-17-REPORT.md) |
| 33 | Player housing | ✅ one house per character bought once for gold, three types that set 3–6 decoration slots and a 10–30 stack chest, ten furniture pieces placed in numbered slots, read-only visits, no stat and no rent. The owner can name the house (1–40 characters) and keep a public guestbook: one 1–160 character note per visitor, newest 25 shown with a total. See [MILESTONE-18-REPORT.md](MILESTONE-18-REPORT.md) and [MILESTONE-20-REPORT.md](MILESTONE-20-REPORT.md) |
| 34 | Cross-server bosses | ✅ three bosses with doors in several worlds, one shared health pool, damage attributed to the first world that struck it, a cross-world board, a global payout and one respawn timer. Cross-world and cross-shard, not a second game database. See [MILESTONE-19-REPORT.md](MILESTONE-19-REPORT.md) |

| 35 | World cadence | ✅ one window per world, six weeks apart from a content epoch, plus a new tier-2 world (**The Glass Coast**, five locations, its Wreckmaster boss, two quests and a door from Nexus Plaza) whose window is 23 Dec 2026, so a closed world and a next release appear in normal play; a world whose window has not arrived refuses entry from another world while travel inside it keeps working; the map shows the calendar, the next window and a closed card's opening date; an operator can open a world now, hold it or reset it to the schedule, each audited. See [MILESTONE-21-REPORT.md](MILESTONE-21-REPORT.md) |

| 36 | Release rehearsal | ✅ one command (`npm run rehearse`) builds the release, boots the server in production mode on a throwaway database, runs the deploy gate, the public endpoints, the metrics token, the full smoke suite, a backup and restore, and the migration set, then reports fifteen checks and exits non-zero on any failure. The rehearsal found a stale smoke check that still expected eleven worlds. A public deploy still needs a host, domain, TLS and provider secrets. See [MILESTONE-22-REPORT.md](MILESTONE-22-REPORT.md) |

| 37 | The Bell Orchard | ✅ a content release after The Glass Coast: tier-2 world with four locations, two enemies, its own cadence window (3 Feb 2027) and a boss with two unique drops. Documented as traceability R201–R203 and QA step 34 rather than a milestone report. |

| 38 | Boss balance pass | ✅ every boss a tier-2 character meets is measured through the real combat engine at its own level and brought into the band: 12–20 rounds, 70% or more wins for a prepared character, last phase in 70% or more fights. Health changed on five bosses; The Rootmother was already inside. `npm run balance:band` reports 6/6. See [MILESTONE-24-REPORT.md](MILESTONE-24-REPORT.md) |

| 39 | Endgame boss balance | ✅ every solo boss up to level 35 is measured at its own level with the best kit that level can wear: four health changes (Cradle Core 7200 → 2500, Ninefold Abbot 12000 → 5500, Lantern Warden 16000 → 3500, Moonfall Oni 20000 → 4300) and `npm run balance:band` reads 10/10. The two raid bosses need four players and the bosses at level 40 and 50 need tier-5 armour that does not exist yet, so both stay out of the band and the sweep names them. See [MILESTONE-25-REPORT.md](MILESTONE-25-REPORT.md) |

| 40 | Tier-5 armour and the last two bosses | ✅ a five-piece tier-5 **Eternity Regalia** set (chest, head, legs, hands, feet) at level 35 with its own set bonus, dropped by the two endgame bosses and sold by the Void Choir vendor; the probe now brings a weapon the boss does not resist, so the sweep covers every solo boss up to level 50: The Unnameable 32000 → 6500, The Eternity Sovereign 60000 → 5700, Moonfall Oni 4300 → 6600 (its M39 number assumed the resisted arcane blade). `npm run balance:band` reads 12/12. See [MILESTONE-26-REPORT.md](MILESTONE-26-REPORT.md) |

| 41 | Raid balance band | ✅ the probe now fights with a party: four characters of the raid's level in the best kit they can wear, a ready party formed through the real services, and the leader opening the raid. `npm run balance:band` covers 12 solo bosses and both raids and reads 14/14; the two raid bosses needed a health cut (The Spire Tyrant 21000 → 4000, The Drowned Choir 30000 → 5000, which is a 10,000 and a 12,500 pool for four players). See [MILESTONE-27-REPORT.md](MILESTONE-27-REPORT.md) |

| 42 | Tier-4 legs and hands | ✅ **Void Leggings** (34 defense) and **Void Gauntlets** (20 defense), tier 4 at level 24, dropped by the Cradle Core and sold by the Void Choir vendor, so a level-24 to 34 character wears a full tier-4 set instead of tier-3 legs and hands. The Void Mantle set still asks for three pieces. `npm run balance:band` reads 14/14 in two runs and no boss health changed. See [MILESTONE-28-REPORT.md](MILESTONE-28-REPORT.md) |

| 43 | A band for the shared bosses | ✅ the probe now measures the three world bosses and the three cross-server bosses by **damage contribution**: one prepared character at the boss's level removes 8–14% of the pool in one life, so 8–13 characters clear it. All six pools were far too large and were cut (The Unnameable 600,000 → 72,000, The Unwritten 900,000 → 80,000, The Ninefold Abbot 240,000 → 70,000, The Ninefold Echo 260,000 → 84,000, The Rootmother 26,000 → 15,000, The Ember Crown 80,000 → 12,000), and every reward step kept its share of the pool. `npm run balance:band` reads 20/20 in two runs. See [MILESTONE-29-REPORT.md](MILESTONE-29-REPORT.md) |

| 44 | The band is a CI gate | ✅ `npm run balance:band` now exits 1 when any boss sits outside its band and names the boss with the numbers that failed; an encounter the sweep cannot measure fails too. The band runs in `.github/workflows/ci.yml` after the tests and inside `npm run verify`, so a green build means the band held. Both paths proven: the full sweep exits 0 at 20/20, and a deliberately wrong health value exits 1. See [MILESTONE-30-REPORT.md](MILESTONE-30-REPORT.md) |

| 45 | A reproducible band | ✅ the probe replaces `Math.random` with a seeded generator before the engine loads, so the same seed and fight count replay the same numbers and verdicts; `--seed <n>` picks another sequence and the default is 1. CI runs the sweep twice and `diff`s the output, so the gate cannot flake on its own dice. Two sweeps at seed 1 are byte-identical; seeds 7, 13, 42 and 99 all read 20/20. See [MILESTONE-31-REPORT.md](MILESTONE-31-REPORT.md) |

| 46 | Margin for the tightest encounters | ✅ The Ninefold Echo pool 84,000 → 76,000 (reward steps 8,100/25,000 → 7,300/22,500), so a character takes 11% instead of 8% of it. The Spire Tyrant's two quakes drop from 18%/25% to 14%/18% and its health rises 4,000 → 4,400 (an 11,000 pool), so the weakest member ends at 16–21% instead of 8–14% and the fight stays at 14–15 rounds. Its attack stayed 108; an attack cut did not move the figure, because both quakes take a share of maximum health. Five seeds read 20/20. See [MILESTONE-46-REPORT.md](MILESTONE-46-REPORT.md) |

| 47 | Two seeds in the gate | ✅ the CI balance step runs seed 1 twice and `diff`s the logs, then runs seed 7, so an encounter outside the band at either seed fails the build. `npm run balance:seeds` runs both seeds for a local check and `npm run verify` uses it. The probe now silences engine warnings (`LOG_LEVEL=error`), because a slow-query line carries a machine-dependent duration. Three seed-1 runs are byte-identical; seed 7 and the two-seed script both read 20/20. See [MILESTONE-47-REPORT.md](MILESTONE-47-REPORT.md) |

| 48 | A second raid profile | ✅ each raid now prints two lines: a prepared party (rare kit, five draughts), which the band gates, and an **unprepared** party (common kit, no draughts), which shows where the raid stops. At seed 1 the Spire Tyrant leaves the unprepared party at 0% wins in 10 rounds with the boss at 20% health, and the Drowned Choir at 0% wins in 13 rounds with the boss at 65%. A raid that an unprepared party clears (70%+ wins) fails the sweep. See [MILESTONE-48-REPORT.md](MILESTONE-48-REPORT.md) |

| 49 | Client live on GitHub Pages | ✅ <https://jiinzaa-creates.github.io/aotm/>: Pages enabled (workflow build), `deploy.yml` gates, builds for the project path, publishes and verifies the live URL. The repository went public so the free plan could publish. Two live-only bugs were found and fixed: same-origin API calls lost the `/aotm/` prefix, and an HTML body crashed the JSON parse. The game is not playable yet: the server has no public host. See [MILESTONE-49-REPORT.md](MILESTONE-49-REPORT.md) |

| 50 | A Pages client can hold a session | ✅ the server accepts a listed origin with credentials on `/api` (exact CORS origin, `204` preflight, `Vary: Origin`) and on the socket, and keeps the cookie's protection: `HttpOnly` everywhere, `SameSite=Lax` by default, and when a Pages client needs `SameSite=None; Secure` the server refuses a write with no `Origin` instead of trusting it. `SESSION_COOKIE_SAMESITE=none` without `CROSS_SITE_ORIGINS` fails at boot. `tests/cors.test.ts` boots both shapes; 271 tests pass. See [MILESTONE-50-REPORT.md](docs/MILESTONE-50-REPORT.md) |

| 51 | One-click backend config | ➖ Withdrawn in M53. Supabase + Cloudflare became the one backend (row 52), so the hosting blueprint, its plan file and its report file were removed. The requirement it carried — one config file that describes the server, its database and HTTPS — is now met by `wrangler.jsonc` with `cloudflare/worker.mjs`, and CI checks it on every push |

| 52 | Supabase + Cloudflare backend | ✅ `cloudflare/worker.mjs` (one Worker, one Durable Object `world`, one container) and `wrangler.jsonc` (`max_instances: 1`, image `./Dockerfile`, Pages origin with `SESSION_COOKIE_SAMESITE=none`); `npm run cloudflare:check` bundles the Worker and resolves the container with no Docker or account. Supabase project `lmfadecrcxxgavdmjssx` (Postgres 17, `us-east-2`) is the database; the boot now warns when a hosted URL has no `sslmode`. **Not deployed:** Cloudflare API access fails with code 6003, Containers need Workers Paid, and the database password must be set. See [MILESTONE-52-REPORT.md](MILESTONE-52-REPORT.md) |

| 55 | Cloudflare removed; one Render service | ✅ `wrangler.jsonc`, `cloudflare/worker.mjs`, `scripts/wrangler-config.mjs`, the Cloudflare workflow, its test, its two npm scripts and two dev dependencies are gone; `firebase.json`, `deploy.yml`, `FIREBASE_HOSTING_SETUP.md` and `GITHUB_PAGES_SETUP.md` are gone with them. `render.yaml` describes the only host: one free web service that serves the client and the API on one origin, with Supabase as the database, and `tests/render-config.test.ts` guards it. Nothing is deployed: it needs a Render sign-in and the database password. See [CLOUDFLARE_REMOVAL_REPORT.md](CLOUDFLARE_REMOVAL_REPORT.md) |

Planned: applying the deploy (a Render service and the database password), a party-aware probe with roles (a healer and a tank), the M28 external pentest and a custom domain.

---

## MVP scope in detail (what a player can do on day one)

1. Register, pick a name, choose species/origin/background, allocate 10 points, roll a
   hidden talent, and enter the Crossroads.
2. Read the world, travel between 13 worlds and 58 locations, with locks explained.
3. Fight 30+ enemy types in six AI styles; every action is server-resolved and logged like
   `[YOU] activates Void Compression → [COMBAT] 2,450 damage → [COMBAT] spatial resistance reduced`.
4. Loot 9 rarity tiers with random affixes; equip, compare, upgrade, salvage, sell.
5. Learn 36 abilities from trainers, quests and drops; master them by using them.
6. Complete 18 quests across kill/gather/visit/boss objectives; earn gold, XP, items,
   reputation and titles.
7. Join one of 8 factions; earn rank-gated trainers and reputation.
8. Fight the **shared world boss** with everyone online: global HP bar, per-player damage
   contribution, tiered rewards, kill feed, respawn timer.
9. Chat globally and locally, private-message any online player, see who is in your world
   and location, inspect their profile.
10. Trade through the player market (5% tax), buy from NPC merchants.
11. Climb three leaderboards (power, level, world-boss damage).
12. Log out, come back next session, and find the same character, gear, cooldowns, quest
    progress and even your unfinished fight.

**Explicitly out of MVP:** guilds, parties, PvP arenas, raids, player housing, cosmetic
store, admin UI. Buttons for unimplemented systems are **not rendered** — the UI only shows
what works.

## Minimum graphics set

| Asset | Count | Purpose |
|---|---|---|
| World illustrations | 10 (generated, one per world) | location header art, map cards |
| Boss portraits | 4 (generated) | boss/raid framing |
| Hero/title art | 1 (generated) | auth & character-creation backdrop |
| Ability glyphs | 36 (inline SVG, procedural) | icon family per tree/element |
| Item glyphs | procedural SVG by slot+rarity | inventory readability |
| Combat FX | CSS (impact flash, ring, floating numbers, screen shake) | feedback with zero payload |
| Species/portrait art | procedural SVG sigils + palette per species | character identity without 14 paintings |

All imagery is lazy-loaded, served locally, and never blocks first paint. Total art
payload target < 2.5 MB.

## Testing & acceptance criteria (see docs/05 for the matrix)

- `npm run typecheck` — zero errors across server and web.
- `npm test` — unit tests (formulas, loot, progression, validation) + integration tests
  (auth, persistence across restart, combat authority, economy integrity, WS presence).
- Manual QA script per milestone (happy path + exploit attempts + mobile viewport).
- A milestone is only ✅ when its acceptance criteria have an automated test or a recorded
  manual result. No "looks done" statuses.
