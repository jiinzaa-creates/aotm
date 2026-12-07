# Milestone 1 — Report

**Status: complete and playable.** The vertical slice runs end to end: account → character creation → world exploration → turn-based combat → loot → quests → market → persistence → live presence and chat between two real clients.

## What was built

### Stack (chosen after inspecting the workspace, not before)

| Layer | Choice | Reason |
| --- | --- | --- |
| Runtime | Node 24 with native TypeScript type-stripping | no build step for the server, no transpiler drift |
| Persistence | `node:sqlite` (`DatabaseSync`), WAL, transactions | real ACID storage with zero services to install; Postgres is a documented later step |
| HTTP | hand-rolled router (`server/http.ts`) | ~200 lines, predictable, no framework churn; same-origin CSRF guard and rate limits included |
| Realtime | `ws` | presence, chat, whispers, world-boss broadcasts |
| Client | React 19 + Vite 7, hand-written CSS | fast HMR, no UI kit to fight; the CSS owns the visual identity |
| Content | validated TypeScript data packs | `assertContentValid()` exits the process at boot if anything dangles |

Single process, single database, no external services. Everything the browser sends is a *request*; every number is decided on the server.

### Content shipped

- **11 worlds** (Crossroads hub + 10), 40+ locations, 25 enemies, 11 location bosses, 3 shared world bosses, 20 portals.
- **14 species** with traits and affinities; 8 backgrounds, origins, talents, physiques and bloodlines rolled server-side.
- **36 arts** across 6 trees (martial, ki, arcane, cursed, divine, tech) with costs, cooldowns, combos, statuses and mastery.
- **60+ item templates**, affix rolls, 6 rarities, enhancement, salvage, crafting recipes.
- **19 quests**, 8 factions with five ranks each, 6 trainers, 6 merchants with fixed stock and prices.
- **12 pieces of generated key art** (11 worlds + the login hero), served from `web/public/art`.

### Systems

- **Server-authoritative combat**: turn-based, energy/stamina economy, elements (1.5× weak / 0.55× resisted), statuses, guard/evade, boss phases and telegraphs, persisted encounter state, flee rules, defeat penalty with hub respawn.
- **Progression**: XP curve, level titles, 3 attribute points per level, mastery that rises with use and is capped, power rating from level + attributes + gear.
- **Economy**: player market with 5% tax and transactional settlement, NPC merchants with fixed prices, sell/salvage sinks, no way to mint gold from the client.
- **Persistence**: characters, inventory (per-instance ids), abilities, quests, discoveries, encounters, world bosses and their damage ledgers, market listings, chat, audit log.
- **Multiplayer**: WebSocket presence per world, global/local chat, private whispers, world-boss health broadcasts, online counts.
- **Security**: scrypt password hashing, SHA-256 session tokens at rest, HttpOnly cookies, same-origin mutation guard, per-route rate limits, length/whitelist validation on every input.
- **Interface**: 12 sections (world, character, inventory, arts, quests, map, market, factions, people, rankings, codex, settings), live chat column, toast stack, reward modal, art-driven location headers, responsive down to a single column, keyboard combat shortcuts, reduce-motion and compact density.

## Files

```
server/
  index.ts            boot, world-boss seeding, production static serving, graceful shutdown
  db.ts               schema, transactions, prepared statements, audit log
  http.ts             router, cookies, CSRF/origin guard, rate limits, static files
  auth.ts             scrypt, sessions, username/password rules
  hub.ts              WebSocket presence, chat, PMs, broadcasts
  routes.ts           every /api endpoint, content validation at load
  core.ts             domain types, rng, ids
  content/            worlds, abilities, enemies, items, species, quests, factions (+validator)
  game/               formulas, creation, character, loot, progression, combat, world,
                      quests, inventory, social, shop, state, worldboss
web/
  index.html, vite.config.ts
  src/App.tsx, main.tsx, styles.css, api.ts, useGame.ts, types.ts, ui.tsx, glyphs.tsx, game-types.ts
  src/screens/        AuthScreen, CharacterGate, CreationScreen, GameShell
  src/panels/         Explore, Combat, Character, Inventory, Abilities, Quests, WorldMap,
                      Market, Factions, Social, Rankings, Codex, Settings
  src/components/     ChatRoom
  public/art/         12 generated JPEGs + favicon
docs/                 01 Master Design · 02 Technical · 03 Schema · 04 Roadmap/MVP · 05 QA traceability · 06 QA script · this report
tests/                formulas.test.ts, content.test.ts, api.test.ts
scripts/              smoke.mjs, dev.mjs, backup.mjs, persist-probe.mjs
```

## Verification actually run

| Command | Result |
| --- | --- |
| `npx tsc -p tsconfig.json --noEmit` | exit 0 (server, client, tests) |
| `npm run build` | exit 0 — 52 modules, 324 kB JS (96 kB gzip), 42.6 kB CSS |
| `npm test` | **28 / 28 passing** |
| `node scripts/smoke.mjs` | **32 / 32 checks passed** against the running API |
| restart persistence | stopped the server, restarted it, `scripts/persist-probe.mjs` output byte-identical (characters, xp, gold, hp, location, row counts) |
| two-client multiplayer | test opens two authenticated WebSockets, asserts presence is reported to the first client and that a chat message from one is delivered to the other |
| preview | Vite dev server on :3000, HTTP 200 through the preview hostname, `/api` proxy 200, art and favicon 200 |

The API test boots its own server on port 8811 with a throwaway SQLite file and deletes it, so it is safe to run against a live environment.

## Limitations (stated, not hidden)

- **Not yet built**: guilds, parties, PvP arenas, raids, territory wars, auction house bidding, mail, friends list, password reset. These are labelled as beta work in the UI and are not presented as buttons that do nothing.
- **Balance** is formula-driven and spot-checked by tests; no player telemetry yet.
- **Art** is AI-generated concept art, not final production illustration; species and item art is procedural SVG.
- **Client routing** is tab state, not URLs — a refresh returns to the World tab rather than the last section.
- **Scaling** is single-process, single SQLite file. Postgres and hub fan-out are planned for milestones 25–26; nothing here blocks them.
- Screens were rendered in a real browser at 1024 px: login, character creation, world, character sheet, inventory and combat all drew without console errors, and register → create → fight worked end to end. Every remaining panel was compiled and type-checked but not individually clicked through.

## Next milestone

Milestone 2 is social play: parties with shared encounter visibility, a guild system with bank and ranks reading the existing reputation ledger, and whisper/mail persistence. It reuses the presence hub and faction tables that are already live, so it does not require a schema rewrite.
