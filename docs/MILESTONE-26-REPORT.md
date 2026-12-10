# Milestone 40 — Tier-5 armour and the last two bosses (report)

Status: ✅ shipped. The item table has a full tier-5 armour set, and every solo boss in the game —
up to level 50 — now sits inside the band. Three bosses needed a health change. The probe needed one
fix before it could measure them.

## 1. What shipped

| Part | Detail |
|---|---|
| Eternity Regalia | `server/content/items.ts`: five tier-5 pieces at level 35 — Eternity Plate (chest, 62 defense), Eternity Halo (head, 38), Eternity Greaves (legs, 42), Eternity Gauntlets (hands, 26), Eternity Sabatons (feet, 30). Set bonus: +18 defense at 2 pieces, +240 health at 4, +22 attack and +4% crit at 5 |
| Where it drops | The Unnameable drops the plate and the halo (14% each); The Eternity Sovereign drops the greaves, gauntlets and sabatons (22% each) |
| Where it can be bought | The Void Choir vendor (Choir Reliquary): plate and halo at no reputation, greaves at 150, gauntlets and sabatons at 300. A vendor refuses an item above the buyer's level, so the set only opens at 35 |
| Weapon for the boss | `scripts/balance.mjs`: the probe now picks a weapon by element as well as by strength — a weapon the boss is weak to wins over a stronger neutral one, and a resisted weapon is used only when nothing else exists. Before this, the probe carried the arcane Eternity Edge to both endgame bosses, which resist arcane |
| Sweep range | `MAX_BOSS_LEVEL` 35 → 50. The sweep covers all twelve solo bosses; the two raid bosses were still named and skipped at this point (M41 adds a party probe and measures them) |
| Moonfall Oni | level 31: health 4300 → 6600. Its M39 number was measured with the resisted arcane blade; with a holy weapon the fight fell to 10 rounds |
| The Unnameable | level 40: health 32000 → 6500 |
| The Eternity Sovereign | level 50: health 60000 → 5700 |
| Docs | this report, `MILESTONE-26-PLAN.md`, roadmap row 40 and its **Planned** line, traceability `R210`–`R212`, QA script step 37 and the README tool row |

Attack, defense, agility, abilities, phases, enrage, loot chances and rewards of the bosses did not
change, apart from the new armour drops. No other item changed.

## 2. Verification

`npm run balance:band` (20 fights per boss, prepared character at the boss's level, best wearable
kit, five draughts). Two runs are shown, because the probe rolls dice and item affixes:

| Boss | Level | Health | Wins | Rounds | Last phase | Lowest health | Verdict |
|---|---|---|---|---|---|---|---|
| The Rootmother | 7 | 1250 | 100% | 16–17 | 100% | 44–48% | ok |
| The Ashen King | 10 | 1100 | 100% | 14–16 | 100% | 28–30% | ok |
| Orochi Echo | 13 | 2400 | 100% | 15 | 100% | 30–32% | ok |
| The Wreckmaster | 15 | 2150 | 100% | 14–15 | 100% | 27–30% | ok |
| The Skyline Harbinger | 16 | 2800 | 100% | 16 | 100% | 30–32% | ok |
| The Graft-Mother | 17 | 2600 | 100% | 14–15 | 95–100% | 31% | ok |
| Cradle Core | 18 | 2500 | 100% | 15–16 | 95–100% | 28–32% | ok |
| The Ninefold Abbot | 25 | 5500 | 100% | 13–15 | 90% | 33–35% | ok |
| The Lantern Warden | 28 | 3500 | 100% | 15–16 | 100% | 28% | ok |
| Moonfall Oni | 31 | 6600 | 100% | 15–18 | 85% | 28–32% | ok |
| The Unnameable | 40 | 6500 | 90–95% | 16–17 | 80–85% | 27–28% | ok |
| The Eternity Sovereign | 50 | 5700 | 100% | 14–15 | 90–100% | 35–36% | ok |

```
skipped spire-tyrant: raid boss for four players (The Sundered Spire)
skipped drowned-choir: raid boss for four players (The Drowned Cathedral)

12/12 bosses inside the band
```

Exit 0. Before the changes, at their old health, the probe measured The Unnameable at 0% wins in 35
rounds with the lowest health at 7% and The Eternity Sovereign at 0% wins in 38 rounds with the
lowest health at 4%; neither fight ever reached its last phase.

The three-character view of The Unnameable (`npm run balance -- the-unnameable 20`): a level-40
character in common best kit with three draughts wins 20% in 17 rounds with the last phase in 40% of
fights, and the same level in rare kit with five draughts wins 100% in 16 rounds with the last phase
in 100%. The common-kit case is below the band on purpose: the sweep's "prepared character" wears
rare gear at the boss's level, and the final boss should not fall to the cheapest kit.

| Command | Result |
|---|---|
| `npm run balance:band` | 12/12 inside the band, exit 0 (two runs) |
| `npm run balance -- the-unnameable 20` | rare kit 100% wins in 16 rounds, level 42 rare kit 95% in 15; common kit 20%, which is under-geared |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test` | all tests pass |
| `npx prettier --check .` | clean |

## 3. Things worth knowing

- The Eternity Sovereign resists arcane, holy, physical, fire, ice and lightning and is weak to
  void, so a prepared player uses the Singularity Orb, not the Eternity Edge that the same boss
  drops. Its 5700 health is lower than Moonfall Oni's 6600, but the fight lasts 14–15 rounds for the
  same reason: the player deals 392–435 a round against 382–450 there. Health is not the only number
  that sets fight length.
- Health is still the only tuned field. The Sovereign's attack of 400 and the Unnameable's 264 are
  unchanged, so a player who ignores the telegraphs still dies quickly.
- The probe never casts abilities, so a real rotation kills faster than these numbers. The band
  therefore holds or improves in play.

## 4. Next

- A band for the two four-player raid bosses needs a party-aware probe. (Done in M41: see
  [MILESTONE-27-REPORT.md](MILESTONE-27-REPORT.md).)
- The M28 external pentest and the first public deploy (host, domain, TLS, secrets) are still the two
  outstanding items that cannot be done in this workspace.
