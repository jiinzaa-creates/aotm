# Milestone 32 — Seasonal cosmetic pass (plan)

Built against the M31 store. A season gives every player a free track of cosmetic rewards
earned by playing; the store keeps selling the open catalog. No real money, no stat reward.

## What already exists (M31)

- A validated catalog in `server/content/cosmetics.ts` with four slots and twelve store items.
- `cosmetic_owned` (account-wide, with the price paid) and `cosmetic_equipped`
  (per character, one per slot).
- `server/game/cosmetics.ts` as the only writer, with audit rows and a stat-free guarantee.
- A Cosmetics panel and a Look strip on the character sheet.

## Design

**Seasons are fixed windows.** A season is 28 days, aligned with the arena season epoch
(2026-01-05 UTC) so "season 1" means the same thing in both systems. The id is `s1`, `s2`, …
and is derived from the clock, never stored.

**Progress reuses M29 telemetry.** Every milestone the game already records — a fight, a win,
a level, a claimed quest, a new world — is a telemetry row with an opaque `user_ref`. The pass
reads those rows for the current season window and adds weighted points:

| Event | Points | Why |
|---|---|---|
| `combat_victory` | 15 | the main loop |
| `quest_claimed` | 30 | deliberate play |
| `level_up` | 60 | long-term progress |
| `world_entered` | 10 | exploration |
| `encounter_started`, `combat_defeat`, `character_created`, `account_created` | 0 | no reward for losing or existing |

No new gameplay hooks are added: the pass is a read over rows that already exist.

**A day is capped.** An account earns at most 400 points in one UTC day. The cap is kept in the
same ledger row (`day_start`, `day_points`), so a long session cannot skip the track; the rows
above the cap are marked as counted and forfeited.

**Progress is a ledger, not a live sum.** `season_progress` stores the points and the last
telemetry row id it has counted. A read adds only rows with a higher id, so the same event is
never counted twice and the revenue of a read is idempotent. This keeps working when telemetry
retention prunes old rows: counted points stay in the ledger.

**Rewards are pass-only cosmetics.** The catalog gains `source: 'store' | 'pass'` and an
optional season tag. Pass items have price 0 and cannot be bought: `buyCosmetic` refuses them
with `not_for_sale`. Claiming a tier inserts a `cosmetic_owned` row with `price_paid = 0`, so a
reward behaves exactly like a purchase — same wardrobe, same equip rules, same audit trail.

**Claiming is account-wide and once per tier.** `season_claim(user_id, season_id, tier)` is the
primary key. A claim needs the tier reached and unclaimed; a second claim is refused.

## Sub-milestones

| Step | Work | Done when |
|---|---|---|
| M32.1 | Season content: `server/content/pass.ts` (window, tiers, weights), catalog `source`/`season`, six pass-only rewards, boot validation, store refusal | `validateContent()` passes; buy refuses a pass item |
| M32.2 | Schema `0016` in both engines, `server/game/pass.ts` (sync ledger, tiers view, claim), suite `tests/pass.test.ts` | Season math, idempotent sync, tier thresholds and claim rules proven |
| M32.3 | API `GET /api/pass`, `POST /api/pass/claim` with validation and a rate limit | Live drill: progress appears, claim grants the cosmetic |
| M32.4 | Client: **Pass** panel (progress bar, tiers, claim), wardrobe shows pass rewards as such | Panel typechecked and built; wardrobe hint links to the pass |
| M32.5 | Docs: report, roadmap, QA traceability and script, infrastructure, schema doc, README | Gate green, report states limits |

## Acceptance criteria

- A season window is 28 days from the shared epoch; the id and days-left are derived from the clock.
- An account earns at most 400 points in one UTC day; the excess is counted and forfeited.
- Points are counted once per telemetry row, inside the current season window only.
- A tier shows `reached` at its threshold and `claimed` after a claim.
- A claim before the threshold is refused; a second claim of the same tier is refused.
- A claim grants the cosmetic to the account and writes `cosmetic.*` audit evidence.
- A pass reward cannot be bought for gold.
- Equipping a pass reward works exactly like a bought cosmetic and changes no stat.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`, `npm run build` pass.

## Out of scope

- Real-money purchase of the pass or of tiers.
- Seasonal resets of ownership: a reward earned in one season is kept forever.
- A paid track, tier skips, or a second reward for the same tier.
- New gameplay hooks; the pass reads telemetry that other systems already write.
