# The notice board

Batch 54. One table, one read route, one write route. Migration **0043** adds
`notices`; no character column moves and no gameplay result depends on it.

## The table

```
notices(id, character_id, kind, title, body, action, dedupe_key, read_at, created_at)
  PRIMARY KEY (id)
  FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
  INDEX (character_id, created_at DESC)
  UNIQUE INDEX (character_id, dedupe_key) WHERE dedupe_key IS NOT NULL
```

Only the server writes here. There is no client route that creates a notice, no
free text from a player, and no field a request body can fill. `kind` and
`action` come from closed lists in `server/content/notices.ts`, and the title and
body are built there from values the game already holds.

The board narrates: an invitation, a sale, an achievement, a tier, a closed war,
a world that opened. It is **not** chat, mail, presence, loot, the daily reward
or the audit log, and none of those write here.

## Kinds and actions

| Kind | Written by | Action |
| --- | --- | --- |
| `party_invite` | `inviteToParty` | `party` |
| `guild_invite` | `inviteToGuild` | `guild` |
| `friend_request` | `sendFriendRequest` | `open-social` |
| `market_sold` | `buyFromMarket`, for the seller | `market` |
| `achievement` | `awardFor` / `syncAchievementRewards` | `character` |
| `ambition_settled` | the goal settle in `goalsFor` | `character` |
| `profession_tier` | `grantProfessionPoints` | `character` |
| `profession_recipe` | `learnRecipe` | `character` |
| `prestige` | `prestige` | `character` |
| `faction_war_closed` | `settleDueWars`, contributors only | `open-social` |
| `world_rotation` | the notice sweeper, once per day | none |
| `arena_timeout` | `sweepArenas`, queue and bout timeouts | `arena` |
| `trade_settled` | `confirmTrade`, both sides of a direct swap | `trade` |
| `arena_result` | `settleMatch`, both fighters | `arena` |

The closed action set is `open-social`, `market`, `bounties`, `guild`, `party`,
`arena`, `character`. An action is an intent, not a URL: the client maps it to a
tab it already has, and a notice with nowhere useful to go carries no action.
The People panel narrows `open-social` by kind, because one intent covers People
and Factions.

## Rules

- **A notice never costs gameplay.** Every write is queued with `afterCommit` in
  `server/db.ts`: it runs only if the change around it commits, so a rolled-back
  fight announces nothing. Each write is isolated, so a board that cannot be
  written is one warning log line and no more.
- **Dedupe.** `dedupe_key` names the one thing a row is about — an invitation id,
  a listing id, an achievement id, a trade and tier, a war id, a UTC day for a
  world opening. A second write with the same key writes nothing. A refreshed
  party or guild invitation clears the notice for the row it replaced, so one
  waiting invitation is one row.
- **Blocked.** A notice caused by a person (`actorId` on the write) is skipped when
  either side blocked the other. A block also removes existing notices that name
  the other side from both boards. The table has no actor column, so the closed
  player-naming templates' baked-in names identify those rows; removal frees the
  dedupe key, and unblocking does not bring the old notice back.
- **Resolved invitations stop reading as unread.** The unread count asks whether
  the invitation, request or friendship is still there; the list marks the row
  read the next time it is loaded.
- **Cap and expiry.** At most 100 rows per character and 30 days. The prune
  deletes the oldest read row first, then the oldest unread row that is not an
  invitation. An unread invitation is never pruned, so the board may sit above
  its cap until the invitation is answered or lapses.
- **Owner only.** Every read and write takes the character from the session. An
  id that belongs to another character, or to nothing, changes nothing and is no
  error.

## Endpoints

| Call | Auth | Result |
| --- | --- | --- |
| `GET /api/notices` | session | `{notices, unread, total, cap}`, newest first. Each row: `id, kind, label, title, body, action, read, createdAt` |
| `POST /api/notices/read` `{ids?}` or `{all:true}` | session | the same shape plus `updated`; idempotent, at most 200 ids |

The state payload carries one integer, `noticesUnread`: unread rows whose subject
is still open. It is a read-only count, so a page load never writes the board.
The People badge adds it to the unread letters.

The sweeper (`sweepNotices`, every minute) expires rows, prunes any board over
its cap, and announces a world that opened in the last day. The marker for that
last announcement lives in `meta`, so a restart does not say it twice and two
worlds opening on the same day make one line.

## UI

The People panel starts with a **Notices** block: the unread count, the rows,
`Mark read` per row, `Mark all read`, an `Open` button that follows the action,
and the line `Nothing needs you. The doors are quiet.` when the board is empty.
There is no new tab.

## Verification

`tests/notices.test.ts` drives the modules against a throwaway database:

- every kind has a template and writes one row;
- an invitation reaches an offline player and a repeated invitation is one row;
- a guild invitation and a friend request each write their own row, and a second
  friend request writes no second row;
- a blocked inviter writes nothing;
- a sale says so once and the seller's gold still moves by the payout only;
- an achievement and a trade tier are each said once;
- a second journey writes one row;
- a world that opens is said once a day to every character, even after two
  sweeps;
- a closed war tells its contributors and nobody else;
- another character's notice id changes nothing, and marking read is idempotent;
- a resolved invitation stops counting as unread without a write;
- the cap keeps 100, removes read rows first, and never removes an unread
  invitation;
- a row older than 30 days is gone.
