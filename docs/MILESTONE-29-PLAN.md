# Milestone 43 — A band for the shared bosses (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-29-REPORT.md](MILESTONE-29-REPORT.md).

## 1. Why

`npm run balance:band` measures twelve solo bosses and both raids. It does not measure the six shared
bosses: the three world bosses (The Rootmother, The Ninefold Abbot at the peaks, The Unnameable in the
Null Expanse) and the three cross-server bosses (The Ember Crown, The Ninefold Echo, The Unwritten).
Their pools were written by hand and never checked by the probe.

A shared boss is not a solo fight. One pool serves many players, so rounds and wins do not describe
it. The measure that matters is **damage contribution**: how much of the pool one prepared character
removes in one life. That number says how many characters the pool needs.

## 2. Target

The existing band asks for 12–20 rounds, 70% or more wins and a last phase in 70% or more fights. A
shared boss keeps the round ceiling and gets a new measure:

- **8–14% of the pool per prepared character in one life**, at the boss's level, in the best kit that
  level can wear, with five draughts.
- That means 8–13 prepared characters clear the pool. Fewer than eight players makes the pool too
  large; more than thirteen makes it too small.
- The fight ends at the 20-round ceiling or when the character falls, whichever comes first.

## 3. Plan

1. Add a shared view to the probe: place a prepared character at the first door, reset the pool and
   the contribution board, fight through the real engine, and read the damage the server credited to
   that character.
2. Measure all six pools, then set each pool near 11% of one character's contribution.
3. Keep the reward tiers reachable: each `minDamage` step keeps the share of the pool it had before.
4. Add the six shared bosses to `npm run balance:band`, so one command checks all twenty encounters.
5. Record the numbers. Change no boss stat other than the shared pools.
