# Milestone 48 — A second raid profile (report)

Status: ✅ shipped. Each raid now prints two lines: the prepared party the band gates, and an
unprepared party (common kit, no draughts) that shows where the raid stops being survivable.

## 1. What shipped

| Part | Detail |
|---|---|
| Unprepared profile | `scripts/balance.mjs`: in `bandBosses()`, every raid runs a second profile with `makeRaidGroup(raid, boss, boss.level, 'common', 0)` — same level, same four characters' worth of party, common kit, **no draughts** |
| Line | `raidLine()` marks the profile `common kit, no draughts`, and prints wins, rounds, the last phase reached, the lowest member health, damage dealt and damage taken per round |
| Its own verdict | `stops here` below 70% wins; `clears without preparation` at 70% or above. The second prints `Unprepared party clears <name> at N% wins; the raid needs more pressure.` and fails the sweep |
| Band summary | unchanged: `20/20 bosses inside the band`, because only the prepared rows are band rows |

No boss, item or mechanic changed.

## 2. What the sweep shows

Seed 1, 20 attempts per profile:

| Raid | Line | Wins | Rounds | Last phase | Lowest member | Dealt / round |
|---|---|---|---|---|---|---|
| The Spire Tyrant | rare kit, 5 draughts | 100% | 14 | 100% | 18% | 827 |
| The Spire Tyrant | common kit, no draughts | 0% | 10 | 20% | 3% | 697 |
| The Drowned Choir | rare kit, 5 draughts | 100% | 14 | 100% | 30% | 1003 |
| The Drowned Choir | common kit, no draughts | 0% | 13 | 65% | 1% | 889 |

Seed 7: the Spire's unprepared party reaches the 25% last phase and the Choir's reaches 70%; both
still win nothing.

Read as a player: without kit and draughts the Spire party dies with the Tyrant at about a fifth of
its health, and the Choir party dies with the Choir at about two thirds. Kit and draughts are worth
the difference between a loss there and a clean 100% win.

## 3. Verification

| Check | Result |
|---|---|
| Three seed-1 sweeps | byte-identical; `20/20 bosses inside the band`, exit 0 |
| Seed 7 | exit 0, `20/20`, both unprepared lines read `stops here` |
| `npm run balance:seeds` | exit 0, both seeds 20/20 |
| `npm run typecheck` / `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | 256 pass, 0 fail |

## 4. Things worth knowing

- The reverse gate is deliberate: if a party with no draughts and common gear clears a raid, the raid
  asks nothing of its players, and the sweep fails with the raid's name. Both raids are far from that
  line today, with 0% wins in 40 attempts across two seeds.
- The unprepared line is a report, so it does not carry the band verdict. An `ok`-style verdict would
  suggest that losing is acceptable in band terms; `stops here` says what it is.
- Damage per round barely moves between the two profiles (827 against 697 on the Spire). The gap is
  survival, not damage: common kit and no draughts cut how long the party lives, so the fight ends
  before the boss does.
- The first attempt at this change crashed with `Cannot access 'unprepared' before initialization`
  because the collector was declared after the loop that fills it; it now sits with the other
  collectors at the top of `bandBosses()`.

## 5. Next

- A middle profile (rare kit, no draughts, or common kit with draughts) would separate the value of
  gear from the value of draughts.
- A party-aware probe with roles (a healer and a tank) would measure the raids the way a real group
  meets them.
- The public deploy still needs a host, a domain, TLS and the provider secrets.
