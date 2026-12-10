# Milestone 43 — A band for the shared bosses (report)

Status: ✅ shipped. The probe now measures the three world bosses and the three cross-server bosses by
damage contribution. All six pools were far too large; each was cut to about eleven characters' worth
of damage. `npm run balance:band` reads **20/20 inside the band**.

## 1. What shipped

| Part | Detail |
|---|---|
| Shared view | `scripts/balance.mjs`: a prepared character at the boss's level, best wearable kit, five draughts, placed at the first door of the shared boss. The pool and the `boss_damage` board are reset before every attempt, and the fight plays real turns through `performAction()` |
| Measure | the damage the server credited to that character in one life, for at most 20 rounds. The line prints pool, player health and attack, rounds, damage, share of the pool, players needed to clear, lowest health and a verdict |
| Band | **8–14% of the pool per prepared character**, so 8–13 characters clear it. Same 20-round ceiling as the solo and raid bands |
| Sweep | the six shared bosses join `npm run balance:band`, after the twelve solo bosses and the two raids |
| Single view | `npm run balance -- <wb-id or xb-id>` measures one shared boss; the bare boss id still means the solo door where one exists |

Boss attack, defense, mechanics, loot and respawn timers did not change. Solo and raid health did not
change.

## 2. The pools

| Boss | Kind | Boss level | Pool before | Pool after | Players to clear before → after |
|---|---|---|---|---|---|
| The Rootmother | world | 7 | 26,000 | 15,000 | 16 → 10 |
| The Ashen King (The Ember Crown) | cross | 10 | 80,000 | 12,000 | 67 → 9 |
| The Ninefold Abbot (peaks) | world | 25 | 240,000 | 70,000 | 26 → 8 |
| The Ninefold Abbot (cross) | cross | 25 | 260,000 | 84,000 | 34 → 10 |
| The Unnameable (Expanse) | world | 40 | 600,000 | 72,000 | 84 → 10 |
| The Unnameable (cross) | cross | 40 | 900,000 | 80,000 | 112 → 12 |

The cross-server pool stays larger than its single-world counterpart (84,000 against 70,000, and
80,000 against 72,000), which is the point of a boss that several worlds share.

Every reward step keeps the share of the pool it had before, so the tiers stay reachable:

| Boss | Step 2 before → after | Step 3 before → after |
|---|---|---|
| The Rootmother | 2,500 → 1,400 | 8,000 → 4,600 |
| The Ember Crown | 10,000 → 1,500 | 30,000 → 4,500 |
| The Ninefold Abbot (peaks) | 20,000 → 5,900 | 60,000 → 17,500 |
| The Ninefold Echo (cross) | 25,000 → 8,100 | 80,000 → 25,000 |
| The Unnameable (Expanse) | 50,000 → 6,000 | 150,000 → 18,000 |
| The Unwritten (cross) | 60,000 → 5,400 | 180,000 → 16,000 |

## 3. Verification

`npm run balance:band` (20 fights per encounter; the raids use four characters), run twice:

| Shared boss | Level | Pool | Damage per character | Share | Players | Lowest health | Verdict |
|---|---|---|---|---|---|---|---|
| The Rootmother | 7 | 15,000 | 1,501–1,560 | 10% | 10 | 34–52% | ok |
| The Ember Crown | 10 | 12,000 | 1,387–1,576 | 12–13% | 8–9 | 30% | ok |
| The Ninefold Abbot (peaks) | 25 | 70,000 | 7,624–8,860 | 9–13% | 8–12 | 31–33% | ok |
| The Ninefold Echo (cross) | 25 | 84,000 | 7,654–8,019 | 8–10% | 10–13 | 34% | ok |
| The Unnameable (Expanse) | 40 | 72,000 | 7,577–7,839 | 11% | 10 | 28–30% | ok |
| The Unwritten (cross) | 40 | 80,000 | 7,198–8,371 | 9–10% | 10–12 | 27% | ok |

```
20/20 bosses inside the band
```

Exit 0 in both runs. The twelve solo bosses and both raids kept their M42 numbers.

Every shared fight ran to the 20-round ceiling, so the round count shows that the character never fell:
lowest health was 27% or better in all six. The probe rolls dice and item affixes, so a share moves by
two points between runs. The tightest line is The Ninefold Echo at 8% in the first run, which is the
band floor; its pool is the one to watch if damage ever rises.

## 4. Things worth knowing

- The old pools needed 16 to 112 prepared characters to clear. The Rootmother was the only pool near a
  playable size; the rest were unreachable without a crowd.
- A shared boss attacks one character at a time, so the probe reads one life. In play, a group spreads
  the damage, which makes the pools easier than this number suggests, never harder.
- `settleWorldBoss()` pays on `damage / (max_hp × 0.35)`, so a smaller pool does not make payouts
  cheaper: the same share of the pool buys the same share of the tier.
- The Ember Crown is the level-10 entry point; nine prepared characters is a small group, and it
  respawns in 25 minutes.

## 5. Next

- The band command still returns exit 0 when an encounter is outside the band. Add a failure exit and
  a CI step.
- A party-aware probe with roles (a healer and a tank) would measure the shared bosses the way a real
  group meets them.
