# Milestone 38 — Boss balance pass (report)

Status: ✅ shipped. Every boss a tier-2 character can meet now sits inside the fight band when a
prepared character of its own level fights it. Five bosses needed a health change; one did not.
The M35 balance claim that did not reproduce is corrected in the record.

## 1. What shipped

| Part | Detail |
|---|---|
| Probe tool | `scripts/balance.mjs`: one boss with three characters at its band (`npm run balance -- <boss> [fights]`) or every tier-2 boss at its own level (`npm run balance:band`). It fights through the real combat engine in a temporary database and prints rounds, damage taken, lowest health, last-phase rate and a verdict |
| Band | 12–20 rounds, at least 70% wins for a prepared character at the boss's level, last phase in at least 70% of fights |
| The Ashen King | level 10: health 2300 → 1100 (33 → 15 rounds) |
| Orochi Echo | level 13: health 3800 → 2400 (24 → 13 rounds) |
| The Wreckmaster | level 15: health 4400 → 2150 (33 → 14 rounds) |
| The Skyline Harbinger | level 16: health 5400 → 2800 (31 → 16 rounds) |
| The Graft-Mother | level 17: health 1850 → 2600 (10 → 13 rounds; the 1850 figure was too short) |
| The Rootmother | level 7: unchanged at 1250 health; 19 rounds, 85% wins, already inside the band |
| Corrected record | traceability R196 and `MILESTONE-21-REPORT.md` said the Wreckmaster took 17 rounds and 47% of health for a geared level 15. The probe measured 33 rounds for the same character. Both now record the re-measured numbers and the M38 change |
| Docs | this report, `MILESTONE-24-PLAN.md`, the roadmap rows 37–38, traceability `R204`–`R206`, the QA script step 35, the README tool row and the corrected R196 |

## 2. Verification

`npm run balance:band` (20 fights per boss, prepared character at the boss's level):

| Boss | Level | Health | Wins | Rounds | Last phase | Lowest health | Verdict |
|---|---|---|---|---|---|---|---|
| The Rootmother | 7 | 1250 | 85% | 18 | 90% | 37% | ok |
| The Ashen King | 10 | 1100 | 100% | 16 | 100% | 24% | ok |
| Orochi Echo | 13 | 2400 | 100% | 17 | 100% | 26% | ok |
| The Wreckmaster | 15 | 2150 | 100% | 14 | 100% | 29% | ok |
| The Skyline Harbinger | 16 | 2800 | 100% | 15 | 100% | 33% | ok |
| The Graft-Mother | 17 | 2600 | 100% | 14 | 100% | 28% | ok |

`6/6 bosses inside the band`, exit 0. The rounds move a little between runs (the probe rolls dice);
the band verdicts did not in repeated runs. The same six before the change: only The Rootmother
passed; the others ran 24–33 rounds (or 10 for the Graft-Mother).

The Graft-Mother was also measured with the three band characters from M37:

| Character | Wins | Rounds | Damage taken | Last phase | Lowest health |
|---|---|---|---|---|---|
| level 15, common tier-2 kit, 3 draughts | 39% | 22 | 122 a round | 94% | 13% |
| level 15, rare tier-2 kit, 5 draughts | 100% | 20 | 100 a round | 100% | 27% |
| level 17, rare tier-3 kit, 5 draughts | 100% | 15 | 73 a round | 100% | 31% |

An under-geared character still risks the fight; a prepared one wins it.

| Command | Result |
|---|---|
| `npm run balance:band` | 6/6 inside the band, exit 0 |
| `npm run balance -- graft-mother 100` | 3/3 band characters inside or at the band; recorded above |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | 256 pass, 0 fail |

## 3. Limitations

- The probe casts no abilities and never guards or evades. It is a plain rotation, so a real player
  wins more easily than the numbers show. It is a lower bound on player strength, not a simulation
  of a good player.
- Bosses above level 17 are not measured: the probe models tier-2 and tier-3 gear, and those bosses
  belong to later worlds where tier 4 and tier 5 gear decide the fight. Their numbers are unchanged,
  and a later pass should extend the kit table before touching them.
- "Wins 100%" means a prepared character does not lose to that boss. The tension is in the health
  bar (27–41% left) and in the under-geared case, not in a chance of defeat for a prepared player.
- No boss was fought in a browser during this milestone. The numbers come from the engine the
  browser calls; QA step 35 is the visual check.

## 4. Next

- Extend the kit table to tier 4 and tier 5 and sweep the level 18–35 bosses the same way.
- The world cadence and the release rehearsal stay as they are; the next public deploy still needs
  a host, domain, TLS and provider secrets.
