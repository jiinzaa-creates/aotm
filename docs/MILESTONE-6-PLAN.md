# Milestone 6 — PvP and arenas (roadmap M21)

Status: **implemented** in milestone 6. The plan is kept as the design record; the completion
report, checks and deviations are in `docs/MILESTONE-6-REPORT.md`.
Scope: asynchronous defense teams first, live queues second, with ratings, brackets, seasonal
rewards and anti-win-trading built in from the first commit rather than bolted on.

The goal is that a player can log in alone, fight a real opponent's defense within thirty seconds,
and have that result mean something on a ladder that other players can see and cannot farm.

---

## 1. Why this shape

- **Async first.** A beta population cannot fill a live queue at every hour. A defense team is a
  server-held snapshot of another character, so a match is always available; live queues then sit on
  the same rating, bracket and reward plumbing instead of being a second system.
- **Server-authoritative throughout.** The browser sends an action choice, never a roll, a stat or a
  result. The arena reuses the existing turn engine's damage, status and ability data, but not its
  enemy scaling: both sides fight with `deriveStats` numbers.
- **Deterministic and replayable.** Every match stores its seed and a compact action log, so a
  disputed result can be re-simulated and a rating change explained.
- **No placeholder surfaces.** If a piece is not ready it does not ship a button. Live queue, ladder
  and defense setup each land with their server behaviour and tests.

## 2. Rules the plan fixes

| Question | Decision |
|---|---|
| Rating model | Elo-style, start 1000, expected score `1 / (1 + 10^((Rb − Ra)/400))` |
| K factor | 48 for the first 10 rated matches, 32 through 30, 24 afterwards; delta capped at ±40 |
| Rating floor | 100; no rating can go below it |
| Season reset | Soft: `1000 + (rating − 1000) × 0.25`, peak rating archived |
| Brackets | Bronze < 900, Silver 900–1099, Gold 1100–1299, Platinum 1300–1499, Diamond 1500+ |
| Matchmaking | Async: nearest rating within ±150, widening to ±400 after 15 s. Live: ±100, widening 50 every 20 s to ±400, no bot fallback |
| Same opponent | First two rated matches per pair per 24 h are full value, next two at 25 %, afterwards 0 rating and no rewards |
| Self-match | A user never matches their own character, in either mode |
| Guildmates | Allowed, but rewards at 50 % and rating at 75 %; the pair rule still applies |
| Async defense losses | First 5 rated defenses per day count; later defenses are unrated (shown in the result) |
| Turn timer (live) | 45 s per action; timeout auto-guards; two consecutive timeouts is a forfeit |
| Disconnect (live) | 60 s grace, then forfeit; closing the tab never avoids the loss |
| Consumables | Allowed, one per round, from the character's own bag and consumed server-side |
| Death | No item loss, no gold loss; defeat costs rating and grants consolation only |
| Rewards | Gold and XP per result, titles at tier thresholds, season ladder payouts by mail |
| Seasons | 28 days, fixed calendar in content; season id stored on every rating and match |

Open decisions are collected in §12; the table above is the recommended default for each.

## 3. Schema — migration `0007_pvp_arena.sql` (schema version 7)

```sql
CREATE TABLE pvp_ratings (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  season TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 1000 CHECK (rating >= 100),
  peak INTEGER NOT NULL DEFAULT 1000 CHECK (peak >= 100),
  wins INTEGER NOT NULL DEFAULT 0 CHECK (wins >= 0),
  losses INTEGER NOT NULL DEFAULT 0 CHECK (losses >= 0),
  streak INTEGER NOT NULL DEFAULT 0,
  rated_matches INTEGER NOT NULL DEFAULT 0 CHECK (rated_matches >= 0),
  updated_at INTEGER NOT NULL
);

CREATE TABLE pvp_defense_teams (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  season TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json) AND json_type(snapshot_json) = 'object'),
  power INTEGER NOT NULL CHECK (power >= 0),
  tactics TEXT NOT NULL CHECK (tactics IN ('aggressive', 'balanced', 'defensive')),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE pvp_matches (
  id TEXT PRIMARY KEY,
  season TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('async', 'live')),
  status TEXT NOT NULL CHECK (status IN ('active', 'finished', 'forfeit', 'expired')),
  attacker_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  defender_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  attacker_rating INTEGER NOT NULL,
  defender_rating INTEGER NOT NULL,
  seed TEXT NOT NULL,
  state_json TEXT NOT NULL CHECK (json_valid(state_json)),
  winner_char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  attacker_delta INTEGER NOT NULL DEFAULT 0,
  defender_delta INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK (attacker_char_id <> defender_char_id)
);
CREATE INDEX idx_pvp_matches_attacker ON pvp_matches(attacker_char_id, finished_at);
CREATE INDEX idx_pvp_matches_defender ON pvp_matches(defender_char_id, finished_at);
-- One active match per character, either side, either mode.
CREATE UNIQUE INDEX idx_pvp_one_active_attacker
  ON pvp_matches(attacker_char_id) WHERE status = 'active';
CREATE UNIQUE INDEX idx_pvp_one_active_defender
  ON pvp_matches(defender_char_id) WHERE status = 'active';

CREATE TABLE pvp_actions (
  match_id TEXT NOT NULL REFERENCES pvp_matches(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK (round >= 1),
  action_json TEXT NOT NULL CHECK (json_valid(action_json)),
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, char_id, round)
);

CREATE TABLE pvp_pair_history (
  season TEXT NOT NULL,
  char_lo TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  char_hi TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  rated_matches INTEGER NOT NULL DEFAULT 0,
  last_match_at INTEGER NOT NULL,
  PRIMARY KEY (season, char_lo, char_hi),
  CHECK (char_lo < char_hi)
);

CREATE TABLE pvp_payouts (
  match_id TEXT NOT NULL REFERENCES pvp_matches(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('match', 'defense', 'season')),
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  paid_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, char_id, kind)
);
```

Notes:

- `pvp_ratings` is per character and carries its season, so a season rollover writes new rows and
  keeps the old season readable without a second archive table.
- `pvp_defense_teams.snapshot_json` holds derived stats, ability ids and mastery, tactics and the
  potion threshold. It is built on the server from `derivedFor` and `abilities`; a client may choose
  tactics and an update, never a number.
- The partial unique indexes are the concurrency guard: two simultaneous `INSERT`s for the same
  character fail at the database, not in application code.
- `pvp_payouts` is the idempotency key for every reward path, including season mail, so a retried
  request or a double-finished timer cannot pay twice.
- Down migration drops all six tables and restores `meta.schema_version = '6'`.

Leaderboards need no new table: `leaderboards.key = 'pvp_rating'` and `scope = 'season'` already
exist, so the season ladder is a row there refreshed on rating change and on a periodic sweep.

## 4. Content — `server/content/arena.ts`

Single source for tuning, validated at boot like `content/guilds.ts`:

- `ARENA_SEASON`: id, start, end, soft-reset factor, placement matches, minimum matches for payout.
- `ARENA_BRACKETS`: id, label, min rating, colour, title reward.
- `ARENA_RATING`: start, floor, K by bracket of matches played, delta cap.
- `ARENA_REWARDS`: win/loss gold and XP curves by level, first-win-of-day bonus, defense-win mail,
  tier titles, season payout table by final rank band.
- `ARENA_MATCHMAKING`: async/live windows, widening step and interval.
- `ARENA_ANTI_FARM`: pair window hours, full/partial/zero thresholds, guildmate multipliers,
  defense-loss daily cap.
- `ARENA_TACTICS`: the three defense policies, each a priority list over ability kinds plus a potion
  threshold and a guard rule.

No ability, item or stat is invented in this file; ids must resolve against existing content at boot
or the server refuses to start, the same way guild upgrades are validated.

## 5. Service — `server/game/arena.ts`

Public functions, each returning a view and never trusting client numbers:

| Function | Behaviour |
|---|---|
| `arenaView(char)` | rating, bracket, season, record, defense team state, active match, ladder top 20, today's defense count |
| `setDefense(char, { tactics, refresh })` | validates tactics, snapshots current derived stats and abilities, bumps version; refuses mid-match |
| `startAsyncMatch(char)` | picks the nearest eligible defense snapshot (never own user, pair rules applied), inserts an `active` match with a stored seed and both snapshots, returns the first turn |
| `submitAction(char, matchId, input)` | async: resolves the round immediately, defender policy acts, persists state; live: records the hidden action for the round and resolves when both are in or the timer fires |
| `resolveLiveRound(matchId)` | called when the second action arrives or by the timeout sweeper; applies both actions in speed order, writes the log, advances or finishes |
| `forfeitMatch(char, matchId)` | awards the opponent the win, applies rating and rewards, marks `forfeit`; idempotent |
| `finishMatch(matchId, winner)` | single transaction: winner, rating deltas, pair history, rewards through `pvp_payouts`, leaderboard refresh, socket notifications |
| `joinQueue(char)` / `leaveQueue(char)` | in-memory queue keyed by season and bracket, with a rating snapshot and enqueue time; DB holds only the resulting match |
| `sweepArenas()` | one interval: expire stale queue entries, auto-guard timed-out live turns, forfeit abandoned matches, refresh the season ladder |

Rules enforced here, not in routes:

- every match creation re-checks that both characters exist, are not the same user, and have no
  active match;
- the attacker's rating used for the result is the rating at match creation, not at finish;
- an async defense snapshot cannot change during a match (the match stores its own copy);
- consumables are removed inside the same transaction that applies their effect;
- a finished match can never be finished again (`status` guard plus the payout key);
- rating changes are computed in one place, `applyRating`, and tested independently.

## 6. Rating and matching details

```text
expected(a, b) = 1 / (1 + 10 ^ ((b − a) / 400))
delta(winner, loser) = round(K × (1 − expected(winner, loser)) × pairMultiplier)
```

- Provisional players gain and lose more, but never more than ±40 per match.
- Pair multiplier uses `pvp_pair_history` in the current season inside a 24-hour window:
  1–2 → 1.00, 3–4 → 0.25, 5+ → 0 (and no match reward), which makes a farming loop worthless while
  leaving normal rematches intact.
- Guildmate multiplier: 0.75 rating, 0.5 rewards.
- Defense losses are rated only for the first five defenses per local day; later results still
  update the match record and the defender's mail, marked unrated.
- Bracket is display and matchmaking only. Season rewards use **peak** rating, so deliberately
  dropping to farm a lower bracket gains nothing.
- Async opponent choice: candidates are defense teams in the season whose owner is not the same user
  and whose rating is inside the window; nearest rating wins, ties broken by the oldest
  `updated_at` to spread matches; a candidate seen twice in the last hour is deprioritised.
- Live queue: pairs the two closest ratings in the window; if no pair exists, both wait and the
  window widens on the sweep. Leaving the queue removes the in-memory entry and is idempotent.

## 7. Routes — `server/routes.ts`

All `POST` routes take `{}` when they have no body, follow the existing `ALLOWED_ORIGINS` check, and
answer `401` without a session.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/arena` | — | `arenaView` |
| POST | `/api/arena/defense` | `{ tactics, refresh? }` | updated arena view |
| POST | `/api/arena/async` | `{}` | `{ match, combat }` |
| POST | `/api/arena/action` | `{ matchId, action, abilityId?, itemId? }` | `{ match, combat, outcome? }` |
| POST | `/api/arena/queue` | `{}` | queue state |
| POST | `/api/arena/queue/leave` | `{}` | queue state |
| POST | `/api/arena/forfeit` | `{ matchId }` | final match view |
| GET | `/api/arena/ladder` | `?scope=season&limit=50` | ranked entries |
| GET | `/api/arena/history` | `?limit=20` | the character's matches |

Socket frames: `arena:queued`, `arena:match`, `arena:turn` (round result, never the opponent's
hidden action before resolution), `arena:finished`, `arena:ladder` (only to clients with the panel
open), and `arena:defended` mail notice. Frames carry a `matchId` and a monotonically increasing
round number so a reconnecting client can discard stale turns.

## 8. Client — `web/src/panels/Arena.tsx`

- **Overview:** season countdown, rating and bracket with progress to the next band, record, peak,
  today's rated defenses, and the top of the ladder.
- **Defense:** current snapshot power, tactics select, "refresh from current gear" action, and a
  plain statement that defenses can lose rating while offline (with the daily cap shown).
- **Fight:** reuses the combat presentation — two names and health bars, round log, ability bar,
  potion choice, forfeit with confirmation. The opponent's chosen action is never rendered before
  the round resolves.
- **Live queue:** join/leave, elapsed time, widening bracket indicator; cancelling is always one
  click and never leaves a ghost match.
- **History:** result, rating delta, opponent and bracket, with "unrated — pair limit" or
  "unrated — defense cap" shown where it applies.
- **Reconnect:** opening the panel with an active match restores it from the server; no client-side
  match state is trusted.

`useGame` gains the `arena` frame handling and a toast only for the events a player must not miss
(match found, match finished, defense result mail). `GameShell` gains an **Arena** tab next to
Guild; `game-types.ts` gains the view types.

## 9. Tests — `tests/arena.test.ts` (plus `tests/schema.test.ts`)

Four real accounts, a real server and sockets, in the style of `tests/guild.test.ts`.

**Schema and rating**
1. `0007` applies, the six tables and indexes exist, constraints reject a self-match, a negative
   rating, an unknown tactics value, and a malformed snapshot; rollback restores version 6.
2. `applyRating` matches worked examples for equal, favoured and heavy-underdog pairs; K changes at
   the 10/30 match boundaries; delta never exceeds ±40; floor 100 holds.
3. Soft reset moves a 1600 rating to 1150 and archives the peak.

**Async defense teams**
4. Setting a defense snapshots the server's derived stats; a client-supplied power or stat is
   ignored; changing gear does not change an ongoing match's stored snapshot.
5. An async match is created against an eligible opponent, the attacker's action resolves a round,
   the defense policy answers, and the winner is recorded with a replayable seed.
6. A defense cannot be set during an active match; a second active match is refused by the
   database guard.

**Live queues**
7. Two characters queue and are matched inside the window; each submits a hidden action and the
   round resolves only after both; the opponent's action is absent from the first player's view
   before resolution.
8. A 45-second timeout auto-guards, and two consecutive timeouts forfeit; a disconnect past 60
   seconds forfeits and still applies the loss.
9. Leaving the queue is idempotent and leaves no match; a stale queue entry expires on the sweep.

**Rewards and anti-win-trading**
10. A win pays gold, XP and rating once; a retried finish and a duplicated payout call pay nothing
    more; the payout rows prove a single payment.
11. First-win-of-day pays once per day, not once per win.
12. The same pair: matches 1–2 full, 3–4 at 25 %, 5+ zero rating and zero rewards, all inside the
    window; after the window the pair is full value again.
13. Same-user characters can never be matched (async or live), including by queueing both at once.
14. Deliberate losses: a forfeit chain still loses rating each time, the opponent gains only the
    first two full results, and no consolation exceeds the win payout.
15. Guildmate matches pay 50 % rewards and 75 % rating.
16. Season rewards use peak rating: a player who drops 300 points before rollover keeps the higher
    tier payout.
17. Defense cap: the sixth defense of the day is marked unrated and does not change rating.

**Regression**
18. Arena routes answer `401` unauthenticated, `403` on a foreign origin, and reject an action for
    another character's match.
19. Ratings, defense teams, pair history and payouts survive a server restart; an active match does
    too and resumes from its stored state.

## 10. Build order

| Step | Deliverable | Exit check |
|---|---|---|
| 1 | `0007` migration + schema tests | up/down tests, constraint cases |
| 2 | `content/arena.ts`, `game/arena.ts` rating and brackets | rating unit tests, `arenaView` |
| 3 | Defense snapshots and async matches | async tests 4–6, two-account manual fight |
| 4 | Rewards, pair history, ladder row | reward and anti-farm tests |
| 5 | Live queue, hidden actions, timers, sweeper | live tests 7–9, socket reconnect test |
| 6 | Arena panel and frames | build, two-account manual queue |
| 7 | Season rollover and mail payouts | soft-reset and payout tests |
| 8 | Docs, QA script, report | full suite, typecheck, lint, format |

Each step keeps `typecheck`, `lint`, `format:check` and the full suite green before the next begins.

## 11. Risks and mitigations

- **Balance:** abilities tuned for PvE can produce one-turn kills. Mitigate with a PvP damage scalar
  in content, a per-season tuning pass, and a minimum three-round floor before a finishing blow can
  land in rated matches.
- **Offline rating loss:** a defense team losing while its owner sleeps feels bad. The daily cap,
  the "unrated" label and a defense-win mail keep it fair and legible; the cap is content, not code.
- **Collusion:** pair history stops the obvious loop; same-user and guildmate rules close the rest.
  A full IP/device graph is deliberately out of scope for M21.
- **SQLite contention:** the sweeper and live resolution both write. Keep transactions short, index
  the active-match lookups, and never hold a transaction across a socket send.
- **Cold start:** if too few defense teams exist, async offers a "ladder is forming" state rather
  than an invented opponent; no bots.
- **Reconnect:** the server is the only match state; the client re-reads on every frame and on
  visibility change.

## 12. Open decisions (recommended default in brackets)

1. Rating model: Elo with bracket-of-matches K **[recommended]** vs Glicko-2 with rating deviation.
2. Season length: 28 days **[recommended]** vs calendar month vs 8 weeks.
3. Defense rating loss while offline: capped at five per day **[recommended]** vs fully unrated
   defenses vs uncapped.
4. Consumables in rated matches: allowed, one per round **[recommended]** vs disabled.
5. Guildmate matches: allowed at reduced value **[recommended]** vs blocked.
6. Live queue with nobody online: cancel after 90 s **[recommended]** vs allow a longer wait.
7. Reward currency: gold and XP plus tier titles **[recommended]** vs a new arena currency and
   vendor (adds a vendor, stock and sink to M21).
8. Season payouts: mail at rollover, top 20 % by peak **[recommended]** vs flat participation
   reward.

## 13. Out of scope

Faction wars and territory (M22), raids (M23), spectator mode, cross-server ladders, rating decay
for inactivity, cosmetic rewards, and any real-money surface. Guild chat and guild-versus-guild
content stay with M22 as recorded in the M20 report.
