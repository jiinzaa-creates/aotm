# Milestone 32 — Seasonal cosmetic pass (report)

Status: ✅ shipped. A free 28-day track of cosmetic rewards, counted from the milestones the game
already records, claimed per account, worn like any other cosmetic. No payment provider and no
stat effect.

## 1. What shipped

| Part | Detail |
|---|---|
| Season content | `server/content/pass.ts`: a season is 28 days from the same UTC Monday as the arena season (2026-01-05), so `s1` means one thing in both systems. The id, window and days left come from the clock and are never stored. Six tiers at 100, 250, 500, 900, 1,500 and 2,200 points. Weights: a win 15, a claimed quest 30, a level 60, a new world 10; a defeat, an encounter start, a new character or a new account is worth nothing |
| Catalog | `server/content/cosmetics.ts` gains `source: 'store' \| 'pass'` and an optional `season` tag. Twelve store items keep a positive gold price; six pass rewards cost 0 and carry `season: 's1'`: Ember Initiate Garb (outfit), Archive Sparks (VFX), Cinder Fox (mount), Ember Seal (frame), Archivist Regalia (outfit), Solar Eclipse Aura (VFX). Boot validation rejects a store item with a season tag, a pass item with a price or a bad season tag, a duplicate or non-increasing tier, a tier that grants a store item or an unknown id, and a pass item that no tier grants |
| Cap | `PASS_DAILY_CAP = 400` points per UTC day, kept as `day_start` and `day_points` in the ledger (migration `0017`). A row above the cap is still marked as counted, so the excess is forfeited, not banked. The panel shows the day's total and says when the cap is reached |
| Schema | `migrations/0016_season_pass.sql` and `migrations/postgres/0016_season_pass.sql`: `season_progress(user_id, season_id, points, last_event_id, updated_at)` keyed by account and season, and `season_claim(user_id, season_id, tier, cosmetic_id, claimed_at)` keyed by account, season and tier. Both cascade with the account |
| Service | `server/game/pass.ts`: `passFor` and `claimPassTier`. Progress is a ledger, not a live sum: a read counts only telemetry rows with an id above `last_event_id` that fall inside the season window, so the same event is never worth points twice and counted points survive retention pruning. A claim needs the tier reached and unclaimed, writes `cosmetic_owned` with `price_paid = 0` and a `pass.claim` audit row |
| API | `GET /api/pass`, `POST /api/pass/claim` (`tier` 1–6, 30/min per character). A pass reward cannot be bought: `POST /api/cosmetics/buy` answers `400 not_for_sale` |
| Client | A **Pass** panel: season name, days left, points, a bar to the next tier, all six tiers with rarity, slot, cost and a Claim button when reached, and a link to the wardrobe. The Cosmetics panel labels an unowned pass reward with a **Season pass** button instead of a gold price |
| Docs | This report, `MILESTONE-17-PLAN.md`, the roadmap row, QA traceability (`R175`–`R178`), the schema doc 0016 section, the infrastructure §5.6, the QA script step 27, the README endpoints and suite list, and the design doc's monetization note |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **226 pass, 0 fail** |
| `npm run build` | exit 0 (420.97 kB JS / 119.56 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

New suite — **10 pass** (`tests/pass.test.ts`): seasons are fixed 28-day windows from the epoch;
`passTierFor` returns the highest reached tier; the six rewards are valid pass cosmetics; a fresh
account starts at zero with tier 1 next; telemetry rows add weighted points once and only inside
the window; points stay in the ledger after the rows are deleted; a locked tier and an unknown
tier are refused; a reached tier is claimed once, grants the cosmetic with `price_paid = 0`, moves
no gold, writes the audit row and is wearable; progress and claims are account-wide.

The API suite gained one subtest (**16 pass** in `tests/api.test.ts`): a session reads the track,
a locked claim answers `400 tier_locked` and a forged tier number is rejected. The schema suites
now expect `0016`, `schema_version` 16, and a Postgres rollback of `0016` that removes the season
tables while the cosmetics and telemetry tables survive.

Live drill on a test-mode server (port 8899, temporary SQLite file, fresh account and character):

| Step | Observed |
|---|---|
| `GET /api/pass` | `200`, season `s13`, 0 points, tier 0, next tier 1 at 100 |
| `POST /api/pass/claim` (`tier: 1`) | `400 tier_locked`, "That tier needs 100 season points." |
| Seven `combat_victory` telemetry rows for the account | — |
| `GET /api/pass` | 105 points, tier 1 reached, next tier 2 with 145 remaining |
| `GET /api/pass` again | 105 points (a second read counts nothing twice) |
| `POST /api/pass/claim` (`tier: 1`) | `200`, "Claimed Ember Initiate Garb." |
| Claim the same tier again | `400 already_claimed` |
| `POST /api/cosmetics/buy` (`archive-sparks`) | `400 not_for_sale`, "That reward comes from the season pass, not the store." |
| `GET /api/cosmetics` | `ember-initiate` has `source: 'pass'`, `price: 0`, `owned: true` |
| `POST /api/cosmetics/equip` | `200`, "Ember Initiate Garb equipped." |
| `GET /api/state` | `cosmetics.equipped` lists the outfit with its palette |
| `POST /api/pass/claim` (`tier: 0`) | `400` from the body schema |

Browser check on the preview host, signed in as the drill account: the **Pass** panel renders the
season, the point bar, the six tiers, the `claimed` mark on tier 1 and the daily-cap line
(0 of 400 on a ledger from before `0017`, 145 to tier 2). The **Cosmetics** panel shows an unowned
reward with a **Season pass** button, and the button opens the Pass panel. Screenshots:
`docs/assets/m32-pass-panel.png` and `docs/assets/m32-wardrobe-pass.png`.

## 3. Deviations and limits (stated, not hidden)

1. **Progress is a read of beta telemetry.** The pass has no hooks of its own. It counts
   `combat_victory`, `quest_claimed`, `level_up` and `world_entered` rows that M29 already writes,
   filtered by the account's `user_ref`. If telemetry were disabled, the pass would stop moving.
2. **The cap is per day, not per event type.** A player who reaches 400 points in one day keeps
   playing with no pass reward until the next UTC day. The cap is a code constant, not content.
3. **The season name is content.** Only `s1` has a name ("Season of the Ember Archive"); later
   seasons fall back to `Season N` until content adds one. Rewards are bound to a season tag but
   the tier list is global: a second season needs its own tier list in code.
4. **The panel was viewed at desktop width only.** A phone layout, a narrow stage and a long
   season list were not checked, and the page keeps its scroll position when a panel opens.
5. **A bad claim is silent in the client.** There is no toast when a tier unlocks; the player sees
   the Claim button on the next read.
6. **No free-form telemetry weight.** A new telemetry event is worth nothing until `PASS_POINTS`
   names it, which is on purpose.

## 4. Files

New: `server/content/pass.ts`, `server/game/pass.ts`, `web/src/panels/Pass.tsx`,
`migrations/0016_season_pass.sql`, `migrations/postgres/0016_season_pass.sql`,
`tests/pass.test.ts`, `docs/MILESTONE-17-PLAN.md`, `docs/MILESTONE-17-REPORT.md`.

Changed: `server/content/cosmetics.ts` (source, season, six rewards), `server/content/index.ts`
(catalog and tier validation), `server/game/cosmetics.ts` (`not_for_sale`), `server/routes.ts`
(two routes, one schema, rate limit), `tests/cosmetics.test.ts`, `tests/api.test.ts`,
`tests/schema.test.ts`, `tests/postgres.test.ts`, `package.json` (test list), `web/src/panels/Cosmetics.tsx`,
`web/src/screens/GameShell.tsx`, `web/src/game-types.ts`, `README.md`, `docs/01`, `docs/03`,
`docs/04`, `docs/05`, `docs/06`, `docs/07`.

## 5. Next

M33 is player housing; M34 cross-server bosses; M35 the six-week world cadence. Outstanding from
the launch milestones: the M28 external pentest and the first real deploy (a container and a CI
runner are defined but unverified here).
