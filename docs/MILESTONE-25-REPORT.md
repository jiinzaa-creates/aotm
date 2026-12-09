# Milestone 39 — Endgame boss balance (report)

Status: ✅ shipped. Every solo boss up to level 35 now sits inside the fight band when a prepared
character of its own level fights it. Four bosses needed a health change. The probe itself needed
three fixes before it could measure them.

## 1. What shipped

| Part | Detail |
|---|---|
| Kit table | `scripts/balance.mjs`: `KITS` gains tier 4 (Starfall Glaive, Singularity Orb, Void Mantle, Void Crown, Void Treads, Void Signet) and tier 5 (Eternity Edge, Eternity Relic). For every slot the probe wears the top tier whose `minLevel` the character already meets, and takes the stronger of two same-tier weapons |
| Wear guard | A kit piece above the character's level now stops the run with a clear message. The guard fired on the old tier-3 band, which started at level 11 while every spirit-weave piece needs level 14 |
| World boss guard | `startLocationBoss()` starts the shared world boss when one is live at the same lair. The probe parks that shared fight and starts the location boss, because the shared fight is a different encounter (240,000 health for the Ninefold Echo, not 5,500) |
| Sweep range | `--band` covers every boss up to level 35 and prints one line per boss with player health, attack, wins, rounds, last phase, lowest health, damage dealt and taken; raid bosses are named and skipped |
| Single boss view | For a boss above level 17, `npm run balance -- <boss>` now uses three characters at the boss's own level and level + 2. The level 15–17 trio stays for the tier-2 bosses, so the M37 and M38 records still reproduce |
| Cradle Core | level 18: health 7200 → 2500 |
| The Ninefold Abbot | level 25: health 12000 → 5500 |
| The Lantern Warden | level 28: health 16000 → 3500 |
| Moonfall Oni | level 31: health 20000 → 4300 |
| Docs | this report, `MILESTONE-25-PLAN.md`, the roadmap row 39 and a new **Planned** line, traceability `R207`–`R209`, QA script step 36 and the README tool row |

Attack, defense, abilities, phases, enrage, loot and rewards did not change.

## 2. Verification

`npm run balance:band` (20 fights per boss, prepared character at the boss's level, best wearable
kit, five draughts):

| Boss | Level | Health | Wins | Rounds | Last phase | Lowest health | Verdict |
|---|---|---|---|---|---|---|---|
| The Rootmother | 7 | 1250 | 100% | 16 | 100% | 47% | ok |
| The Ashen King | 10 | 1100 | 100% | 18 | 100% | 29% | ok |
| Orochi Echo | 13 | 2400 | 100% | 17 | 100% | 25% | ok |
| The Wreckmaster | 15 | 2150 | 100% | 14 | 100% | 29% | ok |
| The Skyline Harbinger | 16 | 2800 | 100% | 17 | 100% | 29% | ok |
| The Graft-Mother | 17 | 2600 | 100% | 16 | 100% | 32% | ok |
| Cradle Core | 18 | 2500 | 100% | 17 | 100% | 33% | ok |
| The Ninefold Abbot | 25 | 5500 | 100% | 14 | 95% | 33% | ok |
| The Lantern Warden | 28 | 3500 | 100% | 15 | 100% | 31% | ok |
| Moonfall Oni | 31 | 4300 | 100% | 17 | 90% | 29% | ok |

```
skipped spire-tyrant: raid boss for four players (The Sundered Spire)
skipped drowned-choir: raid boss for four players (The Drowned Cathedral)

10/10 bosses inside the band
```

Exit 0. Before the changes, the same probe measured Cradle Core at 43–46 rounds, The Ninefold Abbot
at 58–66 rounds with 0% wins, The Lantern Warden at 43–46 rounds with 0% wins and Moonfall Oni at
46–50 rounds with 0–50% wins. A run of the same sweep at 40 fights gave the same verdicts with
medians between 13 and 18 rounds. Round medians move 1–2 between runs because the probe rolls dice
and item affixes; no verdict changed in repeated runs.

The Ninefold Abbot with the three level-matched characters (`npm run balance -- nine-echo-abbot 6`):
common kit 100% wins in 17 rounds, rare kit 100% in 16, a level-27 character 100% in 15.

| Command | Result |
|---|---|
| `npm run balance:band` | 10/10 inside the band, exit 0 |
| `npm run balance -- nine-echo-abbot 6` | 3/3 characters inside the band; recorded above |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | 256 pass, 0 fail |

## 3. What the probe changes found

- The old tier-3 band started at level 11, but the whole spirit-weave set needs level 14. The M38
  run for Orochi Echo (level 13) therefore used gear a level-13 character cannot wear. With the
  guard in place the probe wears the best legal kit, and Orochi Echo still sits inside the band at
  15–17 rounds with 100% wins, so the M38 health figure stands.
- `startLocationBoss()` returns the shared world boss when one is live at the same lair. The Ninefold
  Abbot's lair is also a door for The Ninefold Echo, a world boss with 240,000 health. The first
  measurements of that boss were really numbers for the shared fight. The probe now parks the shared
  boss and reports the private door only.

## 4. Limitations

- The probe casts no abilities, never guards and never evades. It is a plain rotation, so a real
  player wins more easily than these numbers show. The numbers are a lower bound on player strength,
  not a simulation of a good player.
- "Wins 100%" means a prepared character does not lose to that boss. The tension sits in the health
  bar (25–33% left at the lowest point) and in the time the fight takes.
- The two raid bosses are out of scope: The Spire Tyrant (22) and The Drowned Choir (30) need exactly
  four ready players. A solo band would only say that a solo character loses.
- Bosses above level 35 are not measured. The item table has a tier-5 weapon and a tier-5 relic but
  no tier-5 armour, so no character can wear a full kit at level 40 or 50. The Unnameable (40) and
  The Eternity Sovereign (50) need that gear before a band means anything. The sweep stops at 35 and
  says so.
- Player damage grows slowly after level 20, while boss health grew 7× from level 18 to 31. The
  health curve now follows the damage the engine actually produces. A deeper look at the damage
  curve is a separate change, and it would move every boss at once.
- No boss was fought in a browser during this milestone. The numbers come from the engine the browser
  calls; QA step 36 is the repeatable check and a browser fight stays a manual step.

## 5. Next

- A tier-5 armour set, then a band for The Unnameable and The Eternity Sovereign.
- A party-aware band for the two raid bosses.
- The M28 external pentest and the first real deploy still need an outside reviewer, a host, a
  domain, TLS and provider secrets.
