# Milestone 7 — Faction wars and territory (roadmap M22)

Scope of this milestone was territory ownership that changes through play: **daily war windows over
the eight faction worlds, contribution from kills and supplied gold, settlement into ownership,
and rank-gated faction quartermasters** whose prices and access reflect who holds the ground.
Raids (M23), content tools (M24) and the Postgres/scale-out work (M25–M30) are untouched.
`docs/MILESTONE-7-PLAN.md` is the design record; this report covers what shipped, the checks and
the two-account playtest.

## 1. What was implemented

### Migration

| File | Adds | Down section |
|---|---|---|
| `migrations/0008_faction_war.sql` | `faction_wars`, `faction_territories`, `faction_war_contributions`, `faction_war_ledger`; six indexes including the unique `(world_id, cycle)` | Drops the four tables and restores `meta.schema_version = '7'` |

The war table records one window per world and cycle, with SQL checks that a settled war has a
settled time and only a settled war can name a winner. Contributions cascade with both the war and
the character, and the ledger is append-only in practice: every kill and supply run leaves a row
with its source, points and gold.

### Content

`server/content/war.ts` is the single source for the war:

* **Time** — fixed 2026-01-01 UTC epoch, 24-hour cycle, six-hour window.
* **Fronts** — the eight worlds with a resident faction, derived from `WORLDS`, including each
  faction's home world and hub.
* **Scoring** — 20 points to claim, 10 gold per point, 50–5,000 gold per supply, 500 points per
  character per window, 2 + level/5 points per kill.
* **Effects** — +10% experience and a 10% vendor discount while holding the world, plus a 40%
  quartermaster markup before the discount.
* **Vendors** — one named quartermaster per faction with a greeting, three items, reputation
  thresholds and declared rarities.

### Service and API

`server/game/factionwar.ts` owns the rules:

* **Windows** — `ensureFactionWars` creates the current cycle's rows once per process cycle;
  `settleDueWars` settles anything past its end; `sweepFactionWars` runs every 30 seconds in
  `server/index.ts`. A request also settles due rows, so a quiet server catches up.
* **Contribution** — `recordFactionKill` is called from `settleVictory`, from
  `settleSharedVictory` once per party participant, and from `settleWorldBossVictory` once per paid
  contributor; it uses the fight's world and the enemy level, refuses a closed window and clamps at
  the cap. `supplyWar` loads the character fresh, checks the oath and window, spends the gold,
  writes the contribution and ledger rows, saves the character and audits the supply.
* **Settlement** — aggregates contribution, applies the 20-point threshold and deterministic
  ordering, upserts the territory, marks the war settled, announces the result in world chat and
  broadcasts a `factionWar` frame. A repeated read cannot settle or flip a world twice.
* **Effects** — `territoryXpMultiplier` is applied in combat; `controlsWorld` gates remote vendor
  access and the discount.
* **Vendors** — `factionWarState` builds the panel view; `buyFactionItem` checks oath, stock,
  access, reputation, level and gold before generating the item, adding it to the bag and saving.

Routes: `GET /api/faction/war`, `POST /api/faction/war/supply`, `POST /api/faction/vendor/buy`.
Bodies are validated, mutations carry the existing origin guard, supply is limited to 12/minute
and vendor purchases to 20/minute. Every mutating response carries the rebuilt state, so the panel
updates without a second read.

`GameState` now includes `factionWar`; the state builder reads the current cycle without inventing
numbers.

### Client

* `web/src/panels/Factions.tsx` — the war board with eight world cards (owner or unclaimed, open or
  closed with a countdown, top-three standings, personal contribution and a 100-gold supply
  button), recent settlements, and the faction quartermaster with its location, access reason,
  discount chip, per-item level/rep requirements, price and buy button.
* Types for the war and vendor views, styles for the board and vendor grid, and a `factionWar`
  socket branch that refreshes the state when a window settles.
* The old "faction wars are scheduled" rules text is replaced with the live rules.

## 2. Files

| Area | Files |
|---|---|
| Schema | `migrations/0008_faction_war.sql` |
| Content | `server/content/war.ts` |
| Service | `server/game/factionwar.ts` |
| Hooks | `server/game/combat.ts` (solo, world-boss and territory XP), `server/game/partycombat.ts` (every shared-kill participant), `server/game/state.ts`, `server/index.ts` (startup and 30-second sweep) |
| API | `server/routes.ts` |
| Client | `web/src/panels/Factions.tsx`, `web/src/types.ts`, `web/src/useGame.ts`, `web/src/styles.css` |
| Tests | `tests/factionwar.test.ts` (new, 11 subtests), `tests/schema.test.ts` (0008 plus migration expectations) |
| Docs | this report, `MILESTONE-7-PLAN.md`, `03`, `04`, `05`, `06`, `README` |

## 3. Two-account playtest

Run in the development preview on schema 8 with **guildivy / Ivy Warden** and **guildrook / Rook
Warden**. Both were level 10 for the walk (the development database was topped up to reach the
faction requirement and vendor stock); no production grant exists.

1. Ivy opened Factions, saw eight fronts open with a five-hour countdown, joined the Wardens of the
   Hedge, and the quartermaster appeared at Hedgegate with three items.
2. Ivy supplied 100 gold to Verdant Frontier. The gold fell, the card showed 10 contribution and
   the faction appeared in the standings.
3. Rook signed in and joined the Ashen Covenant. Supplying 100 gold moved the Ashen total as well.
4. The first settlement attempt exposed a real defect: a character's contribution row kept the
   faction it was created under, so a development faction reset left later supply attributed to the
   old oath. The upsert now updates `faction_id` along with points; the playtest repeated the flow
   and the standings moved correctly.
5. The Verdant Frontier window was closed. On reload the card read **"Ashen Covenant holds"**, its
   recent-settlement line named Ashen, Wardens still showed 10 points and Ashen 40, and seven other
   fronts remained open.
6. Because Ashen held the world Ivy/Rook stood in, the Ashen quartermaster opened remotely from
   Hedgegate, showed the **−10% territory discount**, priced the Greater Healing Draught at 73 gold
   (down from the marked-up base), kept the 300-rep Ashen Heart locked with **"300 rep"**, and
   completed the potion purchase: gold fell and the item entered the bag.
7. The World panel showed the pace of play unchanged; no client number decided a point, a price or
   an owner.

Screenshot (gitignored): `artifacts/faction-war.png`.

## 4. Checks

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0, no warnings |
| Formatting | `npm run format:check` | clean |
| Build | `npm run build` | exit 0 |
| Full suite | `npm test` | **123/123 pass** |
| Faction war suite | `node --no-warnings --test tests/factionwar.test.ts` | 13/13 |
| Schema suite | `node --no-warnings --test tests/schema.test.ts` | 20/20, including 0008 rollback |
| Dev migration | server boot | `migrations.current = "0008"` |
| Live walk | preview, two accounts | supply, settlement, ownership, remote vendor, discount and purchase |

The faction war suite proves: eight fronts start unclaimed; supply needs an oath and an open
window; supplied gold is spent once and audited; the 500-point cap refuses a second supply; a
level-5 kill contributes 3 points; every member of a shared party kill is credited once; every
eligible world-boss contributor is credited once in the boss's world; the leader at 50 vs 40 takes
the world and a repeat read does not settle twice; the holder gets the XP multiplier and remote
discount; rank, oath, location, level and gold gate the quartermaster; territory, contribution and
a purchased item survive a restart; invalid worlds, small supplies and anonymous reads are refused.

## 5. Deviations from the plan

* **All eight worlds share one daily window** rather than staggered per-world windows. It keeps the
  clock understandable and makes a small server's activity concentrate into one defence window.
* **Contribution comes from PvE kills and gold supply.** Party kills credit every participant and
  world-boss kills credit every paid contributor; arena wins do not contribute, because the arena has
  its own seasonal ladder and pair-history rules. Each character still has one 500-point window cap.
* **The faction markup is 40% before the 10% discount.** Faction stock is a convenience and a
  status purchase, not the cheapest route; ordinary merchants still win on price.
* **Ties break by faction id.** A tie does not flip a world to a random or defending faction; the
  ordering is stable and documented.
* **The quartermaster is a panel service**, not a placed NPC. Access is checked against the home
  hub or a controlled world, and the panel explains the travel requirement.
* **The 30-second sweeper** closes windows without a request. A request also settles, so a restart
  or a quiet period does not leave an ended war open.

## 6. Limitations recorded at this milestone

- Arena wins do not add war contribution; the arena has its own ladder and anti-farm rules.
- Party and world-boss contribution is flat per participant based on enemy level, not scaled by
  damage share. A contributor who lands one hit before the group kill is credited the same as the
  finisher, subject to the per-window cap.
- Supply can be sent from anywhere, so gold can be funnelled to a front from a distance. The
  500-point per-character cap limits one wallet; it is not a coalition or account-level limit.
- Ownership has no upkeep, siege timer or decay. A world stays with its holder until another settled
  window is won; an inactive faction keeps its territory.
- A faction cannot be changed through the UI once sworn; the contribution upsert follows the
  current oath for development and any future switch flow.
- The war board shows the current window and the last eight settlements, not a full seasonal war
  history or a per-faction war leaderboard.
- Quartermaster stock is fixed content with no rotating inventory, limited stock or faction
  currency; purchases use gold.
- The eight fronts share one window and one threshold; there is no per-world difficulty or
  population weighting.

## 7. Next

Roadmap M23 — raids and dungeons v2: four-player raid groups, lockouts and scripted mechanics,
reusing the party encounter pool and the server-authoritative combat loop. The war's contribution
ledger and settlement transaction are the model for raid lockouts and payout idempotency.
