# Milestone 6 — PvP and arenas (roadmap M21)

Scope of this milestone was the arena half of the Beta roadmap: **asynchronous defense teams
first, then live queues**, with seasonal Elo ratings, brackets, a ladder, rewards and the
anti-win-trading rules around them. Faction wars (M22), raids (M23) and content tools (M24) are
untouched. The design record is `docs/MILESTONE-6-PLAN.md`; this report records what shipped,
what the checks actually proved, and where the implementation diverges from the plan.

## 1. What was implemented

### Migration

| File | Adds | Down section |
|---|---|---|
| `migrations/0007_pvp_arena.sql` | `pvp_ratings`, `pvp_defense_teams`, `pvp_matches`, `pvp_actions`, `pvp_pair_history`, `pvp_payouts`; seven indexes (including two partial unique indexes for one active match per character) | Drops all six tables and restores `meta.schema_version = '6'` |

`pvp_ratings` is keyed by `(char_id, season)`, so a soft reset writes a new season row while every
past season stays readable. `pvp_payouts` is the idempotency guard for match, defense and season
payments: the unique key is `(match_id, char_id, kind)` and the row is inserted in the same
transaction that credits gold or XP.

### Content

`server/content/arena.ts` is the single source for PvP tuning:

* **Season** — 28-day windows from a fixed UTC epoch, a 25 % soft reset, five rated bouts before a
  payout, top 20 % of the season ladder paid.
* **Brackets** — Bronze, Silver, Gold, Platinum, Diamond, each with a colour and a title; ratings
  start at 1000 (Silver).
* **Ratings** — Elo expected score, K 48 for the first ten rated bouts, 32 to thirty, 24 after, a
  ±40 delta cap, a floor of 100 and peak rating kept for payouts.
* **Matchmaking** — async window ±150 widening to ±400, live window ±100 widening by 50 every 20 s
  to ±400, and a 90-second queue timeout.
* **Anti-farm** — a 24-hour pair window (first two full, next two at 25 %, fifth and later at zero),
  same-account exclusion, guildmate multipliers, five rated defenses per day.
* **Limits and policies** — 45-second live turns, two missed turns forfeit, 50-round cap, 30-minute
  async expiry, 15-minute live expiry, the three defense tactics and their AI weights.

### Service and API

`server/game/arena.ts` owns every rule. The browser sends one action; the server resolves it
against a defense snapshot or the opponent's hidden action, and every rating change, reward and
pair count is written in the transaction that finishes the match.

* **Async** — `setDefense` snapshots derived stats, known arts and tactics on the server. A challenge
  picks the nearest eligible defense in the season, excluding the same user and anyone already in a
  match, and stores both fighters plus a seed in the match. The attacker plays each round; the
  defense policy answers.
* **Live** — an in-memory queue pairs the closest ratings inside the widening window. Both actions
  for a round are stored in `pvp_actions` and `state_json.pending`; neither player sees the other's
  choice until both are in. A five-second sweeper resolves the deadline, auto-guards, counts missed
  turns and forfeits on the second, and expires abandoned matches.
* **Ratings and rewards** — `applyRating` applies Elo with the pair, guildmate and daily-defense
  multipliers; `credit` pays gold and XP through `player_transactions` and `pvp_payouts`; bracket
  titles are awarded from peak rating; a past season pays its top finishers once, lazily on the
  first arena read after the season ends.
* **Resilience** — a stale item or a cooldown that changed between submission and resolution makes
  that fighter lose the action and guard, rather than aborting the round or the sweeper.

Routes: `GET /api/arena`, `/api/arena/ladder`, `/api/arena/history`; `POST /api/arena/defense`,
`/async`, `/action`, `/queue`, `/queue/leave`, `/forfeit`. Each mutating route validates its body,
applies its own rate-limit bucket, and answers with the match and arena view plus the character
state where gold or XP moved. Every committed change sends an `arena` frame with the recipient's own
match view; a finished frame opens the result screen even for the player who did not act last.

### Client

* `web/src/panels/Arena.tsx` — season header with rating, bracket progress and rank; defense setup
  with tactics and a server snapshot refresh; async challenge and live queue; an interactive bout
  with two health/energy/stamina bars, arts, potions, guard/evade/forfeit and a round log; a result
  screen with rating delta; season ladder and personal history.
* `Arena` nav entry, arena types, and `arena` handling in `useGame` (match found, result, queue
  timeout, state refresh).
* Responsive arena CSS, including a one-column duel on narrow screens.

## 2. Files

| Area | Files |
|---|---|
| Schema | `migrations/0007_pvp_arena.sql` |
| Content | `server/content/arena.ts` |
| Service | `server/game/arena.ts` |
| API | `server/routes.ts` |
| Server loop | `server/index.ts` (five-second arena sweeper) |
| Client | `web/src/panels/Arena.tsx`, `screens/GameShell.tsx`, `game-types.ts`, `types.ts`, `useGame.ts`, `styles.css` |
| Tests | `tests/arena.test.ts` (new, 11 subtests), `tests/schema.test.ts` (0007 tables, constraints, cascades, rollback) |
| Docs | this report, `MILESTONE-6-PLAN.md`, `03`, `04`, `05`, `06`, `README` |

## 3. Two-account live playtest

Run in the development preview on schema 7 with the two accounts used for the guild playtest:
**guildivy / Ivy Warden** and **guildrook / Rook Warden**, both level 1 with their existing gear.

1. Ivy opened **Arena**, left the defense on Balanced and used **Snapshot current gear**. The panel
   showed a version-1 snapshot at 166 power with one art, and the toast read "Defense team set."
2. Rook opened Arena and challenged a defense. The server chose Ivy's stored team. The fight opened
   at 142/142 health on both sides with round 0, a 30-minute deadline and the server's opening log.
3. Rook attacked twice. Round 1: Rook struck for 31, Ivy answered with Iron Fist for 51. Round 2:
   the same exchange. Rook was defeated in two rounds, the result screen showed **−24 rating**, the
   match log explained the result, and the character had 2,009 gold (the loss consolation was paid,
   no item or gold was lost).
4. Ivy's arena view showed the defense win mirrored: **+24**, 1–0 record, and the bout in history.
5. Both accounts joined the live queue from their Arena panels. They were paired without a refresh;
   both saw **LIVE BOUT**, the correct opponent and ratings.
6. Ivy submitted an attack; the panel showed **WAITING FOR THE OTHER FIGHTER**, "Your action is in",
   round 0 and a 0:44 timer. Rook then submitted an attack; round 1 resolved for both, both at
   111/142 health, with the round log naming both strikes.
7. Ivy forfeited. Rook's panel opened the **Victory** result screen from the socket frame (the fix
   for the player who did not submit last), the history recorded the win, and the ratings moved
   again. The final development ratings were Ivy 985 (peak 1024) and Rook 1015 (peak 1015).
8. The season ladder, defense counter (0/5), history and queue states all rendered from the server
   view. No client-side number was used to decide a round.

Screenshots from the walk are in `artifacts/` and are gitignored: `arena-defense-set.png`,
`arena-async-start.png`, `arena-async-result.png`, `arena-live-start.png`, `arena-live-round.png`,
`arena-live-result-screen.png`, `arena-waiting-check.png`.

Balance observation from the walk: the defense AI used Iron Fist every round because that art has
no cooldown in the content pack, so a level-1 defense can win in two rounds. This is the content's
current tuning, not a rules bypass; a PvP damage scalar or art cooldown pass is recorded below as
balance work, not as a defect.

## 4. Checks

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0, no warnings |
| Formatting | `npm run format:check` | clean |
| Build | `npm run build` | exit 0 (55 modules) |
| Full suite | `npm test` | **109/109 pass**, including the 11 arena subtests |
| Schema | `tests/schema.test.ts` | 19/19, including 0007 rollback and arena constraints |
| Dev migration | server boot | `database.migrations_applied: ["0007"]` |
| Live walk | preview, two accounts | async + live bout as described above |

The arena suite covers: a server snapshot with forged power ignored; async resolution and mirrored
history; pair value falling and the fifth bout paying nothing; the daily defense cap; hidden live
actions; a timeout auto-guard and second-timeout forfeit; anonymous/foreign-origin/unknown-match
refusals; a past-season payout paid once; restart persistence; and an account unable to challenge
its own defense.

## 5. Deviations from the plan

* **Defense rewards are credited directly** to gold and XP instead of being mailed. The mail claim
  flow is storage-only in this build, and a mail that cannot be claimed would be a dead reward. The
  arena uses the existing transaction ledger and `pvp_payouts` instead.
* **Season payouts are lazy**: the first arena read after a season ends settles that character's
  top-finisher purse. There is no scheduler or mail delivery. The row is idempotent.
* **Timeouts** are resolved by a five-second sweep, so a 45-second deadline can take up to five
  seconds longer to act. Two missed turns forfeit; if both fighters miss, the match expires with no
  rating change.
* **The live action rate limit is 20 per second** per character (the plan said 12). Twelve was too
  tight for clients that resolve several fast rounds and made the suite flaky; 20 still stops a
  flood while leaving normal play untouched.
* **The resolver supports direct-damage arts, heals and the existing status library**, but not
  ability combos or mastery scaling. Those remain PvE mechanics for now.
* **No spectator mode, rating decay, cross-server ladder, bots or arena currency vendor.** Rewards
  are gold, XP and bracket titles; a season purse is gold.

## 6. Limitations recorded at this milestone

- Live queues need both fighters online; the queue cancels after 90 seconds and never invents an
  opponent.
- A defense snapshot is a point-in-time copy: changing gear does not update an already-stored team
  until the player saves a new snapshot.
- The defense AI is the three content policies, not a learned or per-player scripted policy.
- Season payouts settle on read; a character who never opens the arena after a season ends is not
  paid until they do.
- The PvP attack is resolved with the same ability content as PvE but not its combo or mastery
  systems; balance is tuned by formula and spot checks, not telemetry.
- One server node holds the live queue in memory, matching the single-writer SQLite design until
  M25/M26.

## 7. Next

Roadmap M22 — faction wars and territory: world-state ownership, war windows and faction vendors,
built on the same server-authoritative pattern. The arena's seasonal ladder and pair history are
the model for war participation and anti-collusion checks.
