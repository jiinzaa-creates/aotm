# Milestone 46 — Margin for the tightest encounters (report)

Status: ✅ shipped. The Ninefold Echo now gives a character 11% of its pool (the floor is 8%), and the
Spire Tyrant leaves its weakest member at 16–21% health (was 8–14%). Five seeds read **20/20 inside
the band**.

## 1. What changed

| Encounter | Before | After |
|---|---|---|
| The Ninefold Echo (cross boss) | pool 84,000, reward steps 8,100 / 25,000 | pool **76,000**, reward steps **7,300 / 22,500** (same share of the pool) |
| The Spire Tyrant (raid) | health 4,000 (a 10,000 pool), Floor Collapse 18%, Last Bell 25% | health **4,400** (an **11,000** pool), Floor Collapse **14%**, Last Bell **18%** |
| Everything else | — | unchanged |

The Spire Tyrant's attack stayed at 108. Its health cut is what makes the fight long enough to stay
off the round floor; the quake cut is what keeps the weakest member alive.

## 2. How the Spire margin was found

The lowest member health did not respond to attack. Cutting the Tyrant from 108 to 96, then to 84,
moved the figure from 8–14% to only 10–13%, because both of its damaging mechanics take a fixed share
of each raider's maximum health (`applyRaidMechanics()` in `server/partycombat.ts`) rather than an
attack-based blow. Two quakes at 18% and 25% take 43% of every raider's health whatever their gear
is, so those two shares are the knob.

Cutting them to 14% and 18% took 11 points of that 43% away and raised the weakest member to 16–21%.
A side effect appeared at once: with less forced damage the party drinks fewer draughts and attacks
more often, so the fight dropped to 12 rounds, which is the floor of the band. Raising the health from
4,000 to 4,400 (a 11,000 pool for four) put it back at 14–15 rounds.

The Drowned Choir was not touched. Its single 15% quake leaves the weakest member at 29–30%.

## 3. Verification

`npm run balance:band -- --seed <n>`, five seeds, 20 fights per encounter:

| Seed | The Ninefold Echo share | The Spire Tyrant |
|---|---|---|
| 1 | 11% | 14 rounds, lowest 18%, 100% wins |
| 7 | 11% | 14 rounds, lowest 16%, 100% wins |
| 13 | 11% | 14 rounds, lowest 21%, 100% wins |
| 42 | 11% | 15 rounds, lowest 17%, 100% wins |
| 99 | 11% | 14 rounds, lowest 19%, 100% wins |

Every seed ends with `20/20 bosses inside the band`, exit 0. Margins now:

| Measure | Value | Band | Room |
|---|---|---|---|
| Ninefold Echo share | 11% | 8–14% | 3 points each side |
| Spire rounds | 14–15 | 12–20 | 2 and 5 |
| Spire lowest member health | 16–21% | a win is the pass rule | 16 points above 0 at the worst roll |

| Check | Result |
|---|---|
| `npm run balance:band` | `20/20 bosses inside the band`, exit 0 |
| `node --test tests/raid.test.ts` | 3 pass; the pool assertion is now 11,000 |
| `npm test` | 256 pass, 0 fail |
| `npm run typecheck` / `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |

## 4. Things worth knowing

- The raid band passes on wins, rounds and the last phase. The lowest member health is reported, not
  gated, so this change makes the raid comfortable rather than fixing a broken verdict. A party that
  misses draughts now has room to recover.
- The Ninefold Echo's floor problem was a pool that needed 13 characters. At 76,000 it needs 10, the
  same as the other shared bosses.
- Cross-server pools still stay larger than their single-world twins: The Ninefold Echo 76,000 against
  The Ninefold Abbot at the peaks 70,000.
- The quake descriptions in `server/content/raids.ts` now name 14% and 18%, so the text a player reads
  matches the numbers the server applies.

## 5. Next

- A band check at two seeds in CI would catch a content change that pushes an encounter back onto an
  edge.
- A party-aware probe with roles (a healer and a tank) would measure the raids the way a real group
  meets them.
- The public deploy still needs a host, a domain, TLS and the provider secrets.
