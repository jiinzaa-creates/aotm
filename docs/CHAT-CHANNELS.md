# Chat channels

Batch 58 adds two channels beside global, local and whisper: **guild** and
**party**.

## What a player sees

- The chat room shows Guild and Party tabs only while the character is in that
  guild or party. The server sends the list with the state payload, and the
  tabs disappear on the next state read after a leave, a kick or a disband.
- A group line carries the label `[guild]` or `[party]`. Global still shows
  `[world]`, local `[local]`, whisper `[pm]`.
- The payload names a channel, never a guild or party id.

## Rules

- The server reads the sender's own `guild_members` or `party_members` row at
  send time. A client cannot name a scope id, so it cannot post into another
  group.
- No guild or party is a plain refusal: "You are not in a guild." or "You are
  not in a party." Nothing is changed to global. An unknown channel is
  "Unknown chat channel."
- Delivery is scoped to current members only. Local chat reaches one world.
  Nothing is broadcast to everyone and filtered later in the browser.
- A block hides both sides of a pair from each other on every channel, in live
  delivery and in history. Unblocking shows the lines again.
- Every channel and both send paths (socket and `POST /api/chat/send`) share
  one limit of 30 lines per minute per character. Whisper keeps its own limit.
- A guild or party line can be reported from the chat room. The server checks
  that the reporter could see that line now and keeps a snapshot for the
  operator. A non-member's report carries no evidence.

## History and retention

The state payload carries, each capped at 30 and block-filtered on the server:

| Channel | Rows |
| --- | --- |
| global | newest 30 |
| local | newest 30 in the character's current world |
| guild | newest 30 for the current guild, or none |
| party | newest 30 for the current party, or none |

Each channel and scope keeps its newest 300 lines; older rows are pruned when a
new line is written. A line keeps the display name it was written with, like
mail, so a later rename does not rewrite it.

## Storage

Migration `0046_guild_party_chat.sql` adds `chat.scope_id` (NULL for global and
local) and the index `idx_chat_scope` on `(channel, scope_id, id DESC)`. The
Postgres mirror is `migrations/postgres/0046_guild_party_chat.sql`.
