# Milestone 34 — Cross-server bosses (report)

Status: ✅ shipped. Three bosses, one shared instance each, doors in several worlds, one health
pool, a per-world damage board, a global payout and one respawn timer. No stat effect and no
territory.

## 1. What shipped

| Part | Detail |
|---|---|
| Content | `server/content/crossboss.ts`: **The Ember Crown** (the Ashen King, 80,000 health, three doors, 25-minute respawn), **The Ninefold Echo** (the Ninefold Abbot, 260,000, three doors, 35 minutes) and **The Unwritten** (the Unnameable, 900,000, three doors, 50 minutes). Each has reward tiers, a call to arms and colours. `validateContent()` rejects an unknown boss, a door in the wrong world, a door that is a world-boss or location-boss door, a shared door, a bad tier and a non-hex colour |
| Schema | `migrations/0019_cross_boss.sql` and `migrations/postgres/0019_cross_boss.sql`: `boss_damage.world_id` (default `''`) plus `idx_boss_damage_world`. The instance itself reuses `world_bosses`, so health, status and the respawn timer need no second table. Both files have a down section |
| Service | `server/game/crossboss.ts`: `ensureCrossBoss`, `crossBossAtLocation`, `crossBossBoard`, `crossBossView`, `crossBossViews` and `crossBossWorldNames`. `worldBossAtLocation()` now checks cross doors after world-boss doors; `recordContribution()` records the world of the first blow; `finishWorldBoss()` and `settleWorldBoss()` resolve a cross definition as well as a world boss |
| Rules | One row per cross boss, whatever the door. Damage needs a live instance and is attributed to the world of a character's first blow on that instance; a later trip adds to the same row and does not move another world's share. A kill pays every contributor from every world once, stops the instance and starts one respawn timer. A dead instance cannot be joined |
| API | `GET /api/crossboss` returns every boss with health, status, doors, per-world damage, top fighters and the reader's part. `POST /api/combat/worldboss` at a door joins the same instance the board names. The kill announcement names the worlds that struck it |
| Client | A **Rifts** rail item and **Cross-server bosses** panel: health bar, status or respawn countdown, doors with **you are here**, damage by world with shares and fighter counts, top fighters with their worlds, your damage and **Join here** at a door. The side card says **cross-server boss active** and names the world count |
| Docs | This report, `MILESTONE-19-PLAN.md`, the roadmap row, traceability (`R184`–`R187`), the schema doc 0019 section, the infrastructure §5.8 and test table, the QA script step 29, the design doc's post-launch note, the README section and suite list |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **245 pass, 0 fail** (70.7 s) |
| `npm run build` | exit 0 (431.99 kB JS / 121.69 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

New suite — **6 pass** (`tests/crossboss.test.ts`): the catalog is valid with nine unique doors;
every rendezvous returns one row, one pool and `cross: true`; damage from two worlds lowers one
pool with 60/40 shares, a later trip does not move the first world's damage, and the view reports
the reader's part and top fighters; a character can join from each door and nowhere else; a kill
pays both worlds, the higher tier pays more, a dead boss cannot be joined, and the timer refills
the pool and clears the board; a world boss keeps its own door and kind.

The API suite gained one subtest (**18 pass** in `tests/api.test.ts`): the board lists three bosses
with no damage, a join at the hub answers `400 no_world_boss`, and a join at Old Watchtower starts
`xb-ember-crown` with `kind: 'cross'`. The schema suite expects `0019`, the `world_id` column and
`idx_boss_damage_world`; the Postgres suite rolls back `0019`, confirms the column is gone while
housing, the season cap, cosmetics and telemetry survive, then reapplies it.

Live drill on a test-mode server (port 8787, temporary SQLite file, one real account):

| Step | Observed |
|---|---|
| `GET /api/crossboss` | `200`, three bosses alive and full health, nine doors, zero damage |
| `POST /api/combat/worldboss` at the hub | `400 no_world_boss` |
| Travel to Old Watchtower, join | `200`, `xb-ember-crown`, `kind: cross`, health 80,000 |
| Three attacks from the Verdant Frontier | health 79,953; board 47 damage, one world, 100% |
| A second character at the Broken Keep joins and strikes | health 79,914; board 86 damage; Verdant 47 (55%), Ashen Crown 39 (45%); top list names both fighters and their worlds |
| `GET /api/state` at the door | `worldBoss.kind: 'cross'`, `worlds: 2` |

The second character was moved to Ashen Crown in the test database instead of walking there,
because a level-1 character cannot pass that world's power gate. This is stated, not hidden.

Browser check on the preview host: the **Cross-server bosses** panel rendered The Ember Crown,
its live health (`79,914 / 80,000`), two fighters, **Join here**, all three doors with **you are
here** on Old Watchtower, damage by world with 55% and 45% bars, and the top-fighter list. The side
card said **cross-server boss active**, `2 fighters · 2 worlds`. The screenshot is 540 px wide:
`docs/assets/m34-crossboss-panel.png`. The screenshot was taken before the small change that makes
the side card show the cross boss name instead of the enemy name, so that display was not viewed.
A wide desktop layout was not viewed.

## 3. Deviations and limits (stated, not hidden)

1. **Cross-world, not cross-database.** The game state is one authoritative process. "Cross-server"
   here means players in different worlds and on different gateway shards hit one instance; it does
   not connect two game databases, and there is no cross-realm transfer.
2. **No schedule.** A cross boss is available until killed and returns after its respawn timer.
   There is no weekend window, announcement timer or operator override.
3. **First-blow attribution.** A character's damage stays credited to the world where they first
   struck that instance, even after travel. This keeps the shares stable but does not measure where
   every later blow landed.
4. **Live-event gold uses the home door.** The payout reads the instance's home world (the first
   rendezvous), not each contributor's world, so a gold event in another door's world does not
   change this payout.
5. **No fight meter.** The shared health bar is live, but a party-style damage meter and phase
   mechanics are not part of this milestone.
6. **Panel evidence is narrow.** The browser check used the narrow panel layout. A wide desktop
   layout and the post-fix side-card name were not viewed.

## 4. Files

New: `server/content/crossboss.ts`, `server/game/crossboss.ts`, `web/src/panels/CrossBoss.tsx`,
`migrations/0019_cross_boss.sql`, `migrations/postgres/0019_cross_boss.sql`,
`tests/crossboss.test.ts`, `docs/MILESTONE-19-PLAN.md`, `docs/MILESTONE-19-REPORT.md`,
`docs/assets/m34-crossboss-panel.png`.

Changed: `server/content/index.ts` (cross-boss validation), `server/game/worldboss.ts` (cross
doors, attribution, settlement, state), `server/game/combat.ts` (world on a contribution),
`server/routes.ts` (`GET /api/crossboss`, kill announcement), `web/src/types.ts`,
`web/src/game-types.ts`, `web/src/screens/GameShell.tsx`, `tests/api.test.ts`,
`tests/schema.test.ts`, `tests/postgres.test.ts`, `package.json`, `README.md`, `docs/01`, `docs/03`,
`docs/04`, `docs/05`, `docs/06`, `docs/07`.

## 5. Next

M35 is the six-week world cadence. Outstanding from the launch milestones: the M28 external pentest
and the first real deploy (a container and a CI runner are defined but unverified here).
