# Milestone 7 — Faction wars and territory (roadmap M22)

Status: **implemented** in milestone 7. This is the design record; the completion report, checks,
playtest and deviations are in `docs/MILESTONE-7-REPORT.md`.

Scope: world-state ownership that changes through real play, daily war windows that close and pay
out without an operator, and faction vendors whose stock and prices mean something. Raids (M23),
content tools (M24) and the Postgres/scale-out work (M25–M30) are untouched.

## 1. The loop

1. A character joins one of the eight factions (level 3, one oath).
2. Every day, each of the eight faction worlds opens a six-hour war window. Outside it the world
   still belongs to somebody; inside it, contribution decides who keeps it.
3. Contribution comes from two server-checked sources: a PvE victory in that world (2 points plus
   one per five enemy levels, credited to every party member or world-boss contributor who fought)
   and gold sent to the front (10 gold per point). A character can add at most 500 points to one
   window.
4. When the window ends, the faction with the most contribution takes the world if it has at least
   20 points. Ties break by faction id. Below the threshold the current owner keeps it, or it stays
   unclaimed.
5. Holding a world gives its members +10% experience there, access to their quartermaster from any
   location in that world, and 10% off that quartermaster's stock.
6. Quartermasters sell three items per faction: a basic item, a reputation item and a consumable.
   Rank, level, gold and access are checked on the server.

The point of the design is that a small server can still change the map: a handful of kills or a
few hundred gold in an open window is enough to claim a world.

## 2. Time

`server/content/war.ts` fixes the epoch (2026-01-01 UTC), a 24-hour cycle and a six-hour window.
`warWindow(now)` derives the current cycle and its boundaries; no cron or operator is required.

`server/game/factionwar.ts` inserts the current cycle's row per world once (`INSERT ... ON CONFLICT
DO NOTHING`), starts the row active, and a 30-second server sweep settles any row whose end has
passed. A request path also settles due rows, so a restart or a quiet period cannot leave a war
open forever. `faction_wars` has a unique `(world_id, cycle)` and SQL checks that only a settled war
has a settlement time and a winner.

## 3. Contribution

| Source | Points | Guard |
|---|---|---|
| Solo PvE kill in the war world | 2 + floor(enemy level / 5) | joined faction, window active, current world, 500-point cap |
| Shared party kill | same, once per participant | every participant in the shared encounter, credited in the fight's world |
| World-boss kill | same, once per contributor | every paid contributor, credited in the boss's world |
| Gold supply | floor(gold / 10) | oath, open window, 50–5,000 gold, cap, gold actually spent |

Every source writes a `faction_war_ledger` row (`kill` or `supply`, points, gold, time) and upserts
the character's contribution row for that war. The upsert keeps the row on the character's current
faction, so a development faction reset cannot leave points attributed to an oath they no longer
hold. The cap is per character per window, not per faction. Party contribution is resolved in
`settleSharedVictory`, so the group kill pays experience, loot and faction points from one server
transaction; a world-boss kill credits every character in `settleWorldBoss`'s payout list.

## 4. Settlement and ownership

At settlement the server aggregates contribution by faction, picks the leader, requires 20 points,
and updates `faction_territories` only if the winner differs from the current owner. It then marks
the war settled with the winner and timestamp, announces the result in world chat and broadcasts a
`factionWar` frame so open panels refresh. Re-reading the same war cannot pay or flip twice.

Ownership is persistent, not a daily scoreboard. A world stays with its holder until a later window
is won by someone else.

## 5. Effects

* **Experience** — `territoryXpMultiplier` feeds `settleVictory`; a member of the controlling faction
  gains 10% more experience in that world, with a combat-log line naming the territory.
* **Quartermaster access** — the faction's vendor is at its home hub. A member may also trade from
  any location in a world their faction controls, representing a field requisition.
* **Discount** — standing in a controlled world gives 10% off the marked-up faction price.

## 6. Vendors

Every faction has a named quartermaster, a greeting and three stock entries in
`server/content/war.ts`. Entries carry a template id, a reputation threshold and a rarity. The
server derives the price from the item's existing formula, adds a 40% faction markup and applies the
territory discount. Purchase checks, in order: own faction, stock exists, access, reputation, level,
gold. It spends gold, generates the item at the declared rarity, adds it to the bag, saves the
character and writes an audit entry.

## 7. Client and API

* `web/src/panels/Factions.tsx` gains the war board (eight world cards with owner, countdown,
  standings, personal contribution and supply button), a recent-settlements strip and the faction
  quartermaster with per-item requirements, price, access explanation and buy controls.
* `GameState` carries `factionWar`; the panel re-renders from the authoritative state returned by
  supply and purchase, and refreshes on a `factionWar` socket frame.
* API: `GET /api/faction/war`, `POST /api/faction/war/supply`, `POST /api/faction/vendor/buy`.
  Bodies are validated, routes are authenticated and rate-limited (`12/min` supply, `20/min`
  vendor), and the existing origin guard applies to mutations.

## 8. Acceptance criteria

- [x] Eight worlds have server-created war rows with a unique world/cycle key.
- [x] Supply requires an oath and an open window; gold falls once and is audited.
- [x] Kills in a war world add points, including every party member and world-boss contributor; the
      per-window cap is enforced.
- [x] Settlement picks a winner at 20+ points, changes ownership and cannot run twice.
- [x] The holder gets +10% XP, remote vendor access and a 10% discount.
- [x] Quartermaster stock is rank/level/location/gold gated and server-priced.
- [x] War and vendor changes survive a restart.
- [x] The schema suite proves the new constraints and rollback.
- [x] A two-account walk changes a world's owner and buys through the quartermaster.
