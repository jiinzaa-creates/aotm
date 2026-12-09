# Milestone 35 — World cadence (report)

Status: ✅ shipped. Every world has one window, six weeks apart. A world before its window refuses
entry from another world and says the date; travel inside it keeps working. The map shows the
calendar, and an operator can open a world now, hold it or reset it to the schedule.

M34 (cross-server bosses) was already complete when this milestone started: its report, roadmap row,
traceability rows and QA step were in place and the gate was green. This report covers M35.

## 1. What shipped

| Part | Detail |
|---|---|
| Content | `server/content/cadence.ts`: `CADENCE_DAYS = 42`, the epoch `2026-11-11` and one window per world, from `-10` (The Crossroads, 17 Sep 2025) to `1` (The Glass Coast, 23 Dec 2026), each with a headline. `windowOpensAt()` is arithmetic on the epoch, `nextWindowAt()` is the next step on the grid, and `formatCadenceDay()` prints `23 Dec 2026`. `validateContent()` rejects a missing or doubled window, a shared or skipped window number, an unknown world, a bad epoch and a headline outside 1–80 characters |
| Schema | `migrations/0021_world_cadence.sql` and `migrations/postgres/0021_world_cadence.sql`: `world_windows(world_id PK, opens_at, scheduled_at, changed_at default 0, changed_by, reason ≤ 80)` plus `idx_world_windows_opens`. Both files have a down section |
| Service | `server/game/cadence.ts`: `ensureWorldWindows()` seeds one row per world and follows a changed content window, `worldIsOpen()`, `assertWorldOpen()`, `cadenceView()`, `openWorldNow()`, `holdWorld()` (1–720 hours) and `resetWorldWindow()`. An operator change is kept when content moves a window |
| Rules | A window in the future refuses a move into that world with `403 world_closed` and the date; a move inside the current world is untouched, so nobody is trapped. A world without a row is not blocked. A refused action writes nothing. No window touches a stat or gold |
| API | `GET /api/cadence` (signed in) returns every window, the open count, the next window on the grid and the soonest waiting world. Admin: `POST /api/admin/worlds/:worldId/open`, `/hold` and `/reset`, each rate-limited and audited as `world.open_early`, `world.hold` or `world.window_reset` |
| Client | The **Map** panel reads the calendar: a closed world card shows a **closed** chip, its opening date and the wait, and offers no Travel button; the **World calendar** panel lists every window with its date, headline and state, the next window and the admin **Open now** / **Reset** buttons |
| New world | `server/content/worlds.ts`: **The Glass Coast**, tier 2, power gate 300, hub **Mirror Harbour**, and five locations (Mirror Harbour, The Landing, The Glass Flats, The Lamp of Hours, The Wrecker’s Trench) with existing enemies and resources, a **Door of Glass** from Nexus Plaza (toll 70) and a free return door. Its window is `1` — 23 Dec 2026, two weeks after the epoch — so the closed state appears in normal play and the calendar has a real next release. It has one quest giver, **Keeper Wick** at The Lamp of Hours, and two quests in a chain: **Lights for the Ledger** (two Scrap Scavengers and a walk on the Glass Flats, 260 experience and 110 gold) and its follow-up **The Wreckmaster’s Hoard** (level 12), which points at the world’s boss. The starter quest is not repeatable because a repeatable quest deletes its row on claim, so it cannot satisfy the follow-up’s prerequisite. Art: `web/public/art/world-glass.jpg` |
| Boss | **The Wreckmaster** in `server/content/enemies.ts`: a level-15 brute with 4400 health, 118 attack and three abilities (Glass Hook, 120; Lantern Drag, 90 holy, weakens; Low Tide, 186 ice, telegraphed) across three phases. It stands in **The Wrecker’s Trench**, a boss location off The Glass Flats with no exit of its own. Loot: the new **Wrecker Hook** (tier-3 weapon, 38 power, holy) and **Ledger Lantern** (tier-3 relic, 14/14), plus Star Metal and Aether Dust; the relic and dust are guaranteed |
| Docs | This report, `MILESTONE-21-PLAN.md`, the roadmap row 35, traceability `R191`–`R194`, the schema doc 0021 section, the infrastructure §5.9 and test table, the QA script step 31, the README section and suite list |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **256 pass, 0 fail** (62.1 s) |
| `npm run build` | exit 0 (437.59 kB JS / 123.10 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

New suite — **6 pass** (`tests/cadence.test.ts`): the calendar gives every world one window with
consecutive six-week steps; every shipped world is open and the next window sits on the grid;
seeding is idempotent and keeps an operator change; a held world refuses entry while local travel
still works and the reset lets the world in; an operator can open a world now and put it back on
the schedule; a bad world and a bad hold are refused and write nothing. The schema suite expects
`0021`, the `world_windows` columns and `idx_world_windows_opens`; the Postgres suite rolls back
`0021`, confirms the table is gone while the guestbook and the cross-boss column survive, then
reapplies it; the API suite gained a subtest for `GET /api/cadence`. A second suite, `tests/quests.test.ts`, adds **1 pass**: a claimed quest leaves the active list, and The Wreckmaster's Hoard unlocks only after Lights for the Ledger is claimed.

Balance probe for The Wreckmaster: 200 fights per case through the real combat engine, attacking
only, on a character with the standard creation attributes and the tier-2 Aegis kit. At level 15
the fight took 17 rounds, cost 47% of health and reached the third phase in 97% of runs, and every
fight was won. The same character at level 12 (the quest's gate) took 20 rounds and 58% of health;
without gear at level 15 it won only 22% of fights, so gear is what makes the fight safe. For
comparison on the same character, Orochi Echo (level 13) cost 39% of health and the Skyline
Harbinger (level 16) cost 79%. The probe was a throwaway script and is not in the suite; the fight
was also played in the browser before this tuning.

## 3. Live drill

Dev server on port 8787 with a scratch SQLite database, migration 21 applied, signed in as an admin
character at Nexus Plaza:

| Step | Observed |
|---|---|
| `GET /api/cadence` | `200`, `days: 42`, `open: 11`, `total: 11`, next window `23 Dec 2026` in 14 days, `nextRelease: null` |
| `POST /api/admin/worlds/verdant-frontier/hold {"hours":48}` | `200`, `Held Verdant Frontier for 48 hours.`, the world waits until `11 Dec 2026` (2 days) |
| `POST /api/travel {"locationId":"hedgegate"}` | `403 world_closed`: `Verdant Frontier is closed until 11 Dec 2026 — 2 days to wait.` |
| `POST /api/admin/worlds/verdant-frontier/open` | `200`, the window is open now, `onSchedule: false`, reason `opened by an operator` |
| `POST /api/travel {"locationId":"hedgegate"}` | `200`, arrived in Hedgegate |
| `POST /api/admin/worlds/verdant-frontier/reset` | `200`, the window is back to `29 Oct 2025`, `onSchedule: true` |
| `GET /api/cadence` with the new world shipped | `open: 12`, `total: 13`, `nextRelease` **The Glass Coast** on 23 Dec 2026 (14 days) |
| `POST /api/travel {"locationId":"mirror-harbour"}` at Nexus Plaza | `403 world_closed`: `The Glass Coast is closed until 23 Dec 2026 — 14 days to wait.` |
| Open The Glass Coast, then travel to The Lamp of Hours | `200`; the state lists **Keeper Wick** and the offer **Lights for the Ledger** (two Scrap Scavengers, a walk on the Glass Flats, 260 experience and 110 gold) |
| `POST /api/quests/accept {"questId":"glass-lights"}` | `200`, `Quest accepted: Lights for the Ledger.`, the quest is active |
| `POST /api/admin/worlds/verdant-frontier/hold {"hours":721}` | `400` |
| The same hold as a non-admin account | `403 admin_required` |
| `SELECT event FROM audit_log WHERE event LIKE 'world.%'` | `world.hold`, `world.open_early`, `world.window_reset` with the world and the old and new times |
| `SELECT COUNT(*) FROM world_windows` | 11 |

Browser check at 1440 px as the admin, with Ninefold Peaks held for 48 hours: the Ninefold card
showed the chips **closed** and **opens 11 Dec 2026**, the hint `Ninefold Peaks opens on 11 Dec
2026 — 2 days to wait.` and no Travel button, while the other cards kept their **Travel to …**
buttons. The **World calendar** listed all eleven windows with their dates and headlines, the next
window `23 Dec 2026 — 14 days away`, the held world with **2 days** and **held 48h**, and the admin
**Open now** / **Reset** buttons. Screenshot: `docs/assets/m35-world-calendar.png`. The hold was
reset after the check. A narrow layout was not viewed.

After The Glass Coast shipped, the same check showed its card with the new key art and the chips
**closed** and **opens 23 Dec 2026**, the hint `The Glass Coast opens on 23 Dec 2026 — 14 days to
wait.` and no Travel button, while the calendar put it first with **14 days**. Screenshot:
`docs/assets/m35-glass-coast-closed.png`.

## 4. Deviations and limits (stated, not hidden)

1. **One new world, not a full one.** The Glass Coast is a small world: a hub, four more
   locations, one quest giver, two quests in a chain and one small boss, using
   existing enemies and resources apart from the boss and its two loot items. It is enough to show
   the closed state and the next release in normal play; from 23 Dec 2026 it opens like any other
   world and the calendar's next release becomes empty until another window is added.
2. **No scheduler.** Nothing opens a world by itself; the window is a date that `travel()` reads on
   every move. A deploy that adds a world with a future window needs no job.
3. **A hold is API-only in the panel.** The map offers **Open now** and **Reset**; holding a world
   for a number of hours is `POST /api/admin/worlds/:worldId/hold`, used by the drill and the QA
   script.
4. **Nobody is ejected.** A closed world keeps the characters inside it, and they can still travel
   inside it. Only entry from another world is refused.
5. **The calendar is read once per visit.** The panel fetches `/api/cadence` on mount and on
   **Refresh**; it does not poll, so a window that opens while the panel is open shows its new state
   after a refresh or a reload.
6. **The list is newest first.** The next release is the first row. A held world moves to wherever
   its new date sits, so it can appear above worlds that opened earlier.

## 5. Files

New: `server/content/cadence.ts`, `server/game/cadence.ts`, `web/public/art/world-glass.jpg`, `migrations/0021_world_cadence.sql`,
`migrations/postgres/0021_world_cadence.sql`, `tests/cadence.test.ts`, `tests/quests.test.ts`, `docs/MILESTONE-21-PLAN.md`,
`docs/MILESTONE-21-REPORT.md`, `docs/assets/m35-world-calendar.png`,
`docs/assets/m35-glass-coast-closed.png`.

Changed: `server/content/index.ts` (window validation, the quest-giver world rule and the export),
`server/content/worlds.ts` (The Glass Coast, its two doors, the Wrecker’s Trench and Keeper Wick),
`server/content/quests.ts` (Lights for the Ledger, The Wreckmaster’s Hoard),
`server/content/enemies.ts` (The Wreckmaster), `server/content/items.ts` (Wrecker Hook, Ledger Lantern),
`server/game/world.ts` (the travel gate), `server/routes.ts` (the
calendar route, three admin routes and the hold schema), `web/src/types.ts`,
`web/src/panels/WorldMap.tsx`, `tests/content.test.ts`, `tests/api.test.ts`, `tests/cadence.test.ts`,
`tests/schema.test.ts`, `tests/postgres.test.ts`, `package.json`, `README.md`, `docs/03`, `docs/04`,
`docs/05`, `docs/06`, `docs/07`.

## 6. Next

The post-launch roadmap is complete through M35. Outstanding from the launch milestones: the M28
external pentest and the first real deploy (a container and a CI runner are defined but unverified
here).
