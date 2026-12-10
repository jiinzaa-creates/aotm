# Milestone 42 — Tier-4 legs and hands (report)

Status: ✅ shipped. A level-24 to level-34 character now wears a full tier-4 set, and every boss is
still inside the band. No boss health changed.

## 1. What shipped

| Part | Detail |
|---|---|
| Void Leggings | `server/content/items.ts`: legs, tier 4, 34 defense, level 24, in the Void Mantle set |
| Void Gauntlets | hands, tier 4, 20 defense, level 24, in the Void Mantle set |
| The set | Void Mantle keeps its three-piece request and its two bonus steps (+12 attack and +12 power at two pieces, +5% crit and +2% evasion at three), so a character picks the best three of the five pieces |
| Sources | the Cradle Core boss drops both (18% each), and the Void Choir vendor stocks both at reputation 150 as rare |
| Probe | `scripts/balance.mjs`: `KITS[4]` now has both pieces, so every character from level 24 up wears them |
| Docs | this report, `MILESTONE-28-PLAN.md`, roadmap row 42 and its **Planned** line, traceability `R216`–`R217`, QA script step 39 |

Boss health, attack, defense, mechanics and every other item did not change.

## 2. Verification

`npm run balance:band` (20 fights per encounter; the raids use four characters), run twice:

| Boss | Level | Health | Wins | Rounds | Last phase | Lowest health | Verdict |
|---|---|---|---|---|---|---|---|
| The Rootmother | 7 | 1250 | 100% | 19 | 100% | 46% | ok |
| The Ashen King | 10 | 1100 | 100% | 17 | 100% | 30% | ok |
| Orochi Echo | 13 | 2400 | 100% | 16 | 100% | 26% | ok |
| The Wreckmaster | 15 | 2150 | 100% | 14 | 100% | 29% | ok |
| The Skyline Harbinger | 16 | 2800 | 100% | 17 | 100% | 30% | ok |
| The Graft-Mother | 17 | 2600 | 100% | 15 | 100% | 29% | ok |
| Cradle Core | 18 | 2500 | 100% | 13–14 | 100% | 34–40% | ok |
| The Ninefold Abbot | 25 | 5500 | 100% | 13–15 | 100% | 36–41% | ok |
| The Lantern Warden | 28 | 3500 | 100% | 14 | 100% | 33–38% | ok |
| Moonfall Oni | 31 | 6600 | 100% | 17–19 | 90–95% | 30–32% | ok |
| The Unnameable | 40 | 6500 | 85–100% | 13–14 | 95–100% | 33% | ok |
| The Eternity Sovereign | 50 | 5700 | 100% | 14 | 90–100% | 29–31% | ok |
| The Spire Tyrant (raid) | 22 | 10000 pool | 100% | 13 | 100% | 8–13% | ok |
| The Drowned Choir (raid) | 30 | 12500 pool | 100% | 13–14 | 100% | 29–30% | ok |

```
14/14 bosses inside the band
```

Exit 0 in both runs. The first run had Moonfall Oni at 19 rounds and The Unnameable at 85% wins; the
second had 17 and 100%. Both are inside the band. The probe rolls dice and item affixes, so a round
count moves by up to two between runs and the win rate by up to 15 points on the tightest boss.

What the new pieces changed:

- A character at level 24 or higher wears two more tier-4 pieces, so it carries about 54 more
  defense than before. Damage taken per round fell for those bosses (The Lantern Warden 55–76, The
  Ninefold Abbot 41–50, Moonfall Oni 80–88) and the lowest health reached rose (Cradle Core 34–40%,
  The Lantern Warden 33–38%). Round counts stayed between 12 and 20, so no boss needed a health
  change.
- Cradle Core is level 18, so the probe still fights it in tier-3 kit; its 13–14 rounds is dice, not
  the new armour.
- The raids are inside the band with the same health as M41. The Spire's lowest member health is 8%
  in one run, which is the tightest number in the sweep.

## 3. Things worth knowing

- The Void Mantle set now has five pieces but still asks for three. That is deliberate: the probe and
  a player both pick the best three, and the bonus steps stay as they were tuned. A five-piece bonus
  would have changed every late boss at once.
- The Void Signet ring is not part of the set, so a full kit keeps one accessory slot outside it.
- The two new pieces are the only tier-4 legs and hands. Level 14–23 characters still wear the
  tier-3 spirit-weave legs and wraps, which is correct for that range.

## 4. Next

- The band command still returns exit 0 when a boss is outside the band. Add a failure exit and a CI
  step before the next content release.
- The shared bosses (world and cross-server) still have no band.
