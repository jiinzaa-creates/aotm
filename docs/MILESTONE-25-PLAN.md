# Milestone 39 — Endgame boss balance (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-25-REPORT.md](MILESTONE-25-REPORT.md).

## 1. Why

Milestone 38 measured every boss a tier-2 character meets and brought six of them into the band.
It stopped at level 17 on purpose: the probe modelled tier-2 and tier-3 gear only, and the level
18–35 bosses expect tier-4 and tier-5 gear. Nobody had measured those bosses, and the probe itself
could not wear the gear they expect.

## 2. What was wrong when the work started

| Problem | Detail |
|---|---|
| No kit for the late worlds | `KITS` in `scripts/balance.mjs` held tier 2 and tier 3 only, so the sweep could not build a character for a level 18, 25, 28 or 31 boss |
| Kit above the level | The tier-3 band started at level 11, but every spirit-weave piece needs level 14. A level-13 character was measured in gear it cannot wear |
| Shared boss instead of the location boss | `startLocationBoss()` starts the shared world boss when one is live at the same lair. The probe did not check, so one boss was fought as a 240,000 health world boss |
| The band stopped at level 17 | Four solo bosses sat outside the band and nobody knew by how much |

## 3. Plan

1. Give the probe a kit table for tier 4 and tier 5, and pick the best piece per slot that the
   character's level can wear. Stop the run when a piece is above the level.
2. Make the sweep cover every solo boss up to level 35.
3. Name the raid bosses and skip them: a four-player fight has no solo band.
4. Park a live world boss before the fight, so the probe fights the private door every time.
5. Measure all of them, then change health only, as in M38.
6. Record the numbers, the tool changes and the limits.

## 4. The band

- 12–20 rounds.
- 70% or more wins for a prepared character at the boss's level.
- The last phase in 70% or more fights.

Health is the tuning knob. Attack, defense, abilities, phases, enrage, loot and rewards stay as they
are. An under-geared character may still lose.

## 5. Out of scope

- Raid bosses: The Spire Tyrant (22) and The Drowned Choir (30) need four players.
- Bosses above level 35: The Unnameable (40) and The Eternity Sovereign (50). The item table has a
  tier-5 weapon and relic but no tier-5 armour, so no character can be geared for them yet.
- The shared world bosses. They are global content with their own large health pool.
- A browser fight. The probe calls the same engine the browser calls; the visual check stays in the
  QA script.
