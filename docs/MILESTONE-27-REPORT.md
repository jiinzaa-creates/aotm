# Milestone 41 — Party-aware raid band (report)

Status: ✅ shipped. The balance probe now fights with a party of four, and the two raid bosses sit
inside the same band as every solo boss. Both needed a large health cut.

## 1. What shipped

| Part | Detail |
|---|---|
| Party probe | `scripts/balance.mjs`: for a raid it builds four characters at the boss's level in the best kit each can wear, forms a party with `createParty` / `joinParty` / `setReady`, and lets the leader open the raid with `startRaid()` — the same services the client uses |
| Party fight | Turns run in party order through `performAction()`, with the solo policy: a draught under 35% health, a heavy attack when stamina allows, a basic strike otherwise. One round is one pass over the four members, so the band keeps its meaning |
| Fallen members | A member at zero health stops acting and wakes at the world hub, so every attempt starts with the party back at the door, at full health, with fresh draughts |
| Raid reset | Each attempt clears the shared fight, the per-character encounters and the weekly lockout rows, so twenty attempts are twenty independent fights against the same boss |
| Raid view | `npm run balance -- spire-tyrant` prints the three-character view for solo bosses and a four-player view for a raid: common kit with three draughts each, and rare kit with five |
| Sweep | `npm run balance:band` now covers 12 solo bosses plus both raids and reads `14/14 bosses inside the band`; the `skipped … raid boss` lines are gone |
| The Spire Tyrant | level 22: health 21000 → 4000 (a four-player pool of 10,000) |
| The Drowned Choir | level 30: health 30000 → 5000 (a four-player pool of 12,500) |
| Test | `tests/raid.test.ts` asserts the shared pool a four-player party gets: 10,000 for the Spire and 12,500 for the Cathedral, both derived from the new base health through `partyEnemyHp(base, 4)` |
| Docs | this report, `MILESTONE-27-PLAN.md`, roadmap row 41 and its **Planned** line, traceability `R213`–`R215`, QA script step 38, the README tool row, and a note on the older rows that said the raids were out of the band |

Attack, defense, agility, abilities, phases, mechanics, loot and lockouts did not change.

## 2. Verification

`npm run balance:band` (20 fights per encounter, prepared characters at the boss's level; a raid
fight is one pass over four characters):

| Boss | Level | Health | Wins | Rounds | Last phase | Lowest health | Verdict |
|---|---|---|---|---|---|---|---|
| The Rootmother | 7 | 1250 | 100% | 16 | 100% | 45% | ok |
| The Ashen King | 10 | 1100 | 100% | 14 | 100% | 30% | ok |
| Orochi Echo | 13 | 2400 | 100% | 16 | 100% | 30% | ok |
| The Wreckmaster | 15 | 2150 | 100% | 14 | 100% | 27% | ok |
| The Skyline Harbinger | 16 | 2800 | 100% | 17 | 100% | 29% | ok |
| The Graft-Mother | 17 | 2600 | 100% | 14 | 95% | 31% | ok |
| Cradle Core | 18 | 2500 | 100% | 16 | 100% | 31% | ok |
| The Ninefold Abbot | 25 | 5500 | 100% | 14 | 100% | 36% | ok |
| The Lantern Warden | 28 | 3500 | 100% | 15 | 100% | 29% | ok |
| Moonfall Oni | 31 | 6600 | 100% | 17 | 85% | 31% | ok |
| The Unnameable | 40 | 6500 | 90% | 16 | 100% | 28% | ok |
| The Eternity Sovereign | 50 | 5700 | 100% | 15 | 100% | 30% | ok |
| The Spire Tyrant (raid) | 22 | 4000 → pool 10000 | 100% | 14 | 100% | 9% | ok |
| The Drowned Choir (raid) | 30 | 5000 → pool 12500 | 100% | 14 | 100% | 29% | ok |

```
14/14 bosses inside the band
```

Exit 0. Before the change, four level-22 characters in rare kit lost every fight to the 52,500-health
Spire in a median of 45 rounds, and four level-30 characters lost every fight to the 75,000-health
Cathedral in 51 rounds; neither party reached the last phase and the lowest member health was 2–3%.

Four-fight view at the new numbers (`npm run balance -- spire-tyrant 4`):

- Spire, common kit and three draughts each: 100% wins in 16 rounds, 268 damage taken a round.
- Spire, rare kit and five draughts each: 100% wins in 13 rounds, 8 draughts used.

`npm run balance -- drowned-choir 6`: common kit 100% in 18 rounds, rare kit 100% in 14.

| Command | Result |
|---|---|
| `npm run balance:band` | 14/14 inside the band, exit 0 |
| `npm run balance -- spire-tyrant 4` | both party profiles inside the band |
| `npm run balance -- drowned-choir 6` | both party profiles inside the band |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npm test` | all tests pass, including `tests/raid.test.ts` |
| `npx prettier --check .` | clean |

## 3. Things worth knowing

- A raid pool is `partyEnemyHp(base, 4)`, so the base health in the content file is what a solo
  character would face. 4000 becomes a 10,000 pool for four players.
- The Spire's two quake mechanics each take a fixed share of maximum health, so they hurt a
  well-geared party as much as a weak one. That is why its lowest member health is 9% and the
  Cathedral's is 29%: the band is met, and the Spire is the tighter fight.
- The probe never casts abilities and never uses crowd control, so a real party kills faster than
  these numbers and has more health to spare. A party that ignores the `[RAID]` lines loses more.
- The probe models four identical damage dealers. A real party with a healer would take less
  damage and would clear faster, which the band does not measure.
- Weekly lockouts are cleared between probe attempts. In play, a raid is one attempt per character
  per week.

## 4. Next

- A party-aware probe with roles (a healer and a tank) would measure the fight as a mixed party.
- The M28 external pentest and the first public deploy (host, domain, TLS, secrets) remain the two
  items that cannot be done in this workspace.
