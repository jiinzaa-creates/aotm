# Milestone 8 Report — Raids & Dungeons v2 (Roadmap M23)

**Status:** complete. Four-player raids, weekly lockouts and health-threshold mechanic scripts are
implemented on top of the existing party encounter pool. The next roadmap item is content
management tools (M24); the Postgres and scale-out work (M25–M30) is untouched.

## 1. What shipped

- **Two four-player raids** at new sanctum entrances:
  - The Sundered Spire (Aegis Metro), against The Spire Tyrant.
  - The Drowned Cathedral (Hollow Moon), against The Drowned Choir.
- **Entry rules:** exactly four party members, all ready, all at the entrance, meeting level and
  derived-power requirements, with no other encounter and no current-week lockout.
- **Shared raid combat:** the existing `party_encounters` row is authoritative for health, statuses,
  phase, log and mechanics; every participant has an encounter row pointing at it. A four-player
  boss uses `partyEnemyHp(base, 4)` (base + 150%).
- **Scripted mechanics:** each raid has three health-threshold scripts. The engine supports:
  - `quake`: damage every participant by a fraction of their max health, with a floor of 1 hp;
  - `fortify`: add or refresh a defense buff on the boss for four rounds;
  - `mend`: restore a fraction of the boss's maximum health, clamped at the maximum.
  Each script is recorded in `party_encounters.mechanics_json`, so it fires once per fight.
- **Weekly lockouts:** `raid_lockouts` is keyed by `(char_id, raid_id, period_start)` and written for
  every participant when the boss falls. The period is Monday 00:00 UTC to Monday 00:00 UTC.
- **Raid panel:** two cards with boss, level/power gates, mechanics, exact entry reason, lockout and
  reset time. The combat view labels a raid and its script count.
- **Content validation:** boot rejects a raid with an unknown world, location, boss or mechanic
  threshold, or a location whose `raid` marker does not match.

## 2. Files

| Area | Files |
|---|---|
| Migration | `migrations/0009_raids.sql` — `raid_lockouts`, `raid_id` and `mechanics_json` on `party_encounters`, three indexes |
| Content | `server/content/raids.ts` (new), two bosses in `server/content/enemies.ts`, two raid locations and two lore NPCs in `server/content/worlds.ts`, `LocationDef.raid` |
| Service | `server/game/raids.ts` (lockouts, entry eligibility, view), `server/game/combat.ts` (`startRaid`, mechanic trigger), `server/game/partycombat.ts` (`applyRaidMechanics`, clear recording, participant insertion) |
| API/state | `server/routes.ts` (`GET /api/raids`, `POST /api/raids/enter`), `server/game/state.ts` (raid board) |
| Client | `web/src/panels/Raids.tsx`, `web/src/screens/GameShell.tsx`, `web/src/types.ts`, `web/src/panels/Combat.tsx`, `web/src/styles.css` |
| Tests | `tests/raid.test.ts` (new), `tests/schema.test.ts` (0009 schema and rollback) |
| Docs | roadmap, QA matrix, QA script, database schema, README, this plan/report |

## 3. Checks

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Formatting | `npm run format:check` | clean |
| Build | `npm run build` | exit 0 |
| Full suite | `npm test` | **128/128 pass** |
| Raid suite | `node --no-warnings --test tests/raid.test.ts` | 3/3 |
| Schema suite | `node --no-warnings --test tests/schema.test.ts` | 21/21, including 0009 rollback |
| Formula suite | `node --no-warnings --test tests/formulas.test.ts` | 11/11, including the fortify defense multiplier |
| Content suite | `node --no-warnings --test tests/content.test.ts` | 9/9, raid content validates |
| Dev migration | server boot | `migrations.current = "0009"` |
| Browser playtest | cloud browser at 1280×900 | Raid board, raid combat header and locked card inspected; entry, victory and lockout exercised |

The raid test uses four real accounts and a real server. It proves:

- a three-member party is refused, and four members still cannot enter until every one is ready;
- a non-leader cannot open the raid;
- a member away from the entrance, a member below the level requirement, and a member below the
  power requirement are each refused with the corresponding reason;
- entry creates one shared boss with 52,500 hp and four participants;
- the 80% quake damages every raider and is logged once;
- the 50% script applies `fortify`; the formula test proves the status raises effective defense,
  and the raid test observes it still active after the next two rounds and gone after the fourth;
- the Drowned Cathedral's 45% Perfect Pitch heals 12% of the shared boss pool, every raider sees
  the new health, the result never exceeds maximum health, and a second action does not fire it
  again; a boundary test drives the same heal helper with a pool near maximum to prove the clamp;
- the kill writes four lockout rows and turns guaranteed drops into loot rolls;
- a cleared raid refuses re-entry;
- the lockout is still present after a full server restart.

The weekly-period unit test proves the Monday boundary and reset arithmetic.

### Visual playtest

A four-character party was seeded at the Sundered Spire and played through the cloud browser at
1280×900. The Raids board showed the weekly reset, both encounters, boss and mechanic details, the
Sundered Spire **open** and the Drowned Cathedral **open but disabled** with its “Travel to The
Drowned Cathedral” reason. Entering the Spire showed a combat header with the raid name, `4-player
raid` and `3 scripted mechanics`, four party members and a `52,500 / 52,500` shared bar. Clearing
the boss showed the victory card and four drops; returning to Raids showed the Spire **locked**
with its clear time, reset time and disabled Enter button, while the cathedral stayed open.

Two issues found during the playtest were fixed:

- the raid cards used the generic three-column arts grid and left an empty third column on desktop;
  the board now uses two columns and collapses to one below 1000 px;
- preview-host POSTs were rejected as cross-origin because the Vite proxy forwards an internal Host;
  `scripts/dev.mjs` now passes `VITE_ALLOWED_HOSTS` through as `ALLOWED_ORIGINS` unless the operator
  set it explicitly.

The preview tunnel rejected WSS handshakes with 502; the same WebSocket handshake succeeds through
the local Vite proxy, so live chat/presence was not part of the preview playtest.

## 4. Deviations and design notes

- **One boss per raid.** The milestone brief calls for raids and scripted mechanics; a multi-room
  raid with trash packs would add a dungeon-progression state machine and is deliberately left for
  a later content pass. Each raid is a complete four-player encounter with three scripts.
- **Mechanics are threshold scripts, not action mechanics.** `quake`, `fortify` and `mend` are
  deterministic and testable. Interruptible casts and positional requirements are not modelled.
- **Lockouts are weekly, per character, per raid.** The party is not locked as a unit; each
  participant receives the same period row. A character can clear the other raid in the same week.
- **The raid requires exactly four.** This is stricter than a party boss and matches the milestone's
  "4-player raids" requirement. The entry function is shared with the UI, so the button cannot
  claim entry is possible when the server would refuse.
- **Existing loot templates are reused.** The bosses guarantee high-tier existing items; raid-only
  item templates would be a content expansion, not an M23 requirement.

## 5. Limitations

- No trash packs, multiple rooms, boss-choice order, difficulty tiers or first-clear bonus.
- No interruptible/positional mechanics; quake damage is clamped so a script cannot kill a
  participant outright.
- Raid groups are same-world and exactly four; there is no cross-world, flexible-size or
  raid-finder matchmaking.
- The UI was visually checked at 1280×900, including entry, victory and lockout. Phone-width
  behaviour was checked only at a glance; the card board collapses below 1000 px, but every touch
  interaction was not replayed at that size.
- Content management tools (M24), Postgres (M25), hub scale-out (M26) and the rest of the launch
  work remain scheduled.

## 6. Next

Roadmap M24 — content management tools: an admin-only tuning overlay over existing content packs,
live balance changes and an audit trail. Raid mechanics and lockouts are now content-driven, so M24
can edit threshold values without changing the combat service. Creating or retiring whole content
entities remains a code-reviewed content change, outside M24.
