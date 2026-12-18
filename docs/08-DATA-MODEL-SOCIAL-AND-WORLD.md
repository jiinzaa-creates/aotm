# AGE OF THE MULTIVERSE — Data Model: Social, Mail, Ledger, World & Progression

Milestone 3 added the persistent structure behind guilds, parties, friends, mail, the player
ledger, world events, achievements and leaderboards. Parties, friends, guilds, arenas, faction wars
and raids now read and write these tables through their services. This document is the contract
those systems satisfy; `tests/schema.test.ts` proves the SQLite database enforces it, and the
Postgres baseline mirrors the same constraints, triggers and cascades.

The tables live in SQLite migrations, each with a complete `down` section; the Postgres baseline is
`migrations/postgres/0010_baseline.sql`:

| Migration | Tables |
|---|---|
| `0002_social_schema.sql` | `guilds`, `guild_members`, `parties`, `party_members`, `friendships` (+ two capacity triggers) |
| `0003_mail_and_ledger.sql` | `mail`, `player_transactions` (+ append-only trigger) |
| `0004_world_and_progression.sql` | `world_events`, `achievements`, `leaderboards`, `leaderboard_entries` |

Eleven tables, 26 indexes (four partial, one of them uniquely partial), 53 `CHECK` constraints
and three triggers. `meta.schema_version` advances with each migration (`4` at the end of this
milestone) and is restored on rollback. `schema_migrations` remains the authority on what ran.

## 1. Social tables

### `guilds` — one row per guild

| Column | Notes |
|---|---|
| `id` | Primary key (UUID from the server) |
| `name` / `name_lower` | Display name and its unique lowercase form (3–32 characters) |
| `tag` / `tag_lower` | 2–5 character tag, unique case-insensitively |
| `motto` | ≤ 160 characters, defaults to empty |
| `leader_char_id` | **Owns the guild and defines the leader.** `UNIQUE`, `REFERENCES characters(id) ON DELETE CASCADE` |
| `treasury`, `xp` | `>= 0`, both default 0 |
| `member_limit` | 2–100, default 20 |
| `created_at`, `updated_at` | Milliseconds since epoch |

Leadership is stored **only** here. The roster has no "leader" rank, so there is no second copy
of that fact to drift out of sync: the officer badge in the UI is `char_id = guilds.leader_char_id`.
A character can own at most one guild (`UNIQUE`), so deleting their character cannot silently
destroy a guild they merely belonged to.

### `guild_members` — the roster

Primary key `(guild_id, char_id)`; both columns cascade.

* `idx_guild_members_one_guild` — **unique** on `char_id`: a character belongs to exactly one
  guild, enforced for every writer including a second concurrent request.
* `rank` is one of `officer`, `member`, `recruit` (leadership is not a rank, see above).
* `contributed_gold` / `contributed_xp` are non-negative counters, so contribution totals cannot
  be used to mint negative treasury.
* `trg_guild_members_capacity` aborts an insert when the roster already holds `member_limit`
  members — a count comparison a `CHECK` cannot express.

### `parties` / `party_members`

`parties` holds `leader_char_id` (`UNIQUE`, cascades), `world_id`, `location_id`, `max_size`
(2–12), `loot_rule` (`need_greed`, `round_robin`, `leader`) and `status` (`open`, `closed`,
`disbanded`). As with guilds, leadership lives on the party row and nowhere else.

`party_members` is `(party_id, char_id, ready, joined_at)`, primary key `(party_id, char_id)`,
`ready` as a 0/1 flag, `idx_party_members_one_party` unique on `char_id` (one party at a time),
and `trg_party_members_capacity` refusing a member past `max_size`.

### `friendships` — requests and accepted friendships

One row per pair, whichever direction the request went:

* `requester_char_id` / `addressee_char_id` both cascade with their character.
* `pair_low` / `pair_high` are **generated stored columns** holding the two ids in sorted order.
  The unique index on `(pair_low, pair_high)` makes A→B and B→A collide, so a pair can never
  hold two rows (a declined or blocked pair is updated in place, not re-requested).
* `status`: `pending`, `accepted`, `declined`, `blocked`.
* `CHECK (requester_char_id <> addressee_char_id)` — no self-friendship.
* `CHECK (status <> 'pending' OR responded_at IS NULL)` — a pending request cannot already be
  answered.

## 2. Mail and the ledger

### `mail` — player inbox

| Column | Notes |
|---|---|
| `sender_char_id` | `REFERENCES characters(id) ON DELETE SET NULL`; NULL for system mail |
| `sender_name` | Display snapshot, kept so deleted senders still render |
| `recipient_char_id` | **Owns the mail.** Cascades: an inbox dies with its character |
| `subject` / `body` | 1–80 and ≤ 4000 characters |
| `gold` | `>= 0` — mail can never carry a negative amount |
| `items_json` | Must be a JSON **array** of attachment objects (`json_valid` + `json_type = 'array'`) |
| `created_at`, `expires_at` | `expires_at > created_at` |
| `read_at`, `claimed_at` | Both must be `>= created_at` when set |

Indexes: `(recipient_char_id, created_at DESC)` for the inbox, a partial index on unread rows,
`(expires_at) WHERE claimed_at IS NULL` for the expiry sweep, and `sender_char_id` for sent mail.

Rewards are attached to mail rather than pushed straight into a character, so a claim can be
made atomic: the transfer, the inventory write and `claimed_at` belong in one `tx()`.

The inbox is read in pages of 50 (`MAIL_PAGE_SIZE`), because the cap allows 100 open player
letters and one read must not carry them all. `GET /api/mail` returns the newest page with
`{mail, unread, cap, pageSize, total}`; `total` counts every row the mailbox holds, so the panel
can say what it has not loaded. `GET /api/mail?before=<createdAt>:<id>` returns the letters older
than that cursor, ordered `created_at DESC, id DESC` — the id is the tiebreaker, so two letters
written in the same millisecond can never skip or repeat at a page boundary. A cursor that does
not parse shows the newest page. `unread` counts the whole mailbox, never the page. Paging is
read-only: send, read, claim, delete and the lazy expiry sweep are unchanged, and a claim on a
letter that expired in the meantime is still refused with `mail_claimed`.

### `player_transactions` — append-only economy history

Every gold, XP or item movement writes one row with the resulting balance, so the current value
can be reconciled against history. The reconciler is tested: the running total of a character's
gold rows must arrive at `characters.gold`. Most writers go through `server/game/receipts.ts`, and
`ref_type` carries the plain-language cause key (`market_sale`, `market_tax`, `trade_give`,
`quest`, `mail_sent_item`, `mail_claimed_item`, and so on); `ref_id` and `counterparty_char_id`
point at the source and the other character without exposing internal keys in a player view.
There is no player-facing history endpoint or panel yet: this table is server-side reconciliation
and operator audit only.

| Column | Notes |
|---|---|
| `char_id` | Cascades. Rows leave only when the character is deleted (a support action) |
| `kind` | `combat`, `quest`, `shop`, `market`, `mail`, `guild`, `repair`, `enhance`, `salvage`, `admin`, `transfer`, `reward` |
| `currency` | `gold`, `xp`, `item` |
| `amount` | Signed for gold/xp, positive quantity for items; `<> 0` |
| `balance_after` | `>= 0` — a recorded balance can never be negative |
| `item_template_id` | Required for `item`, forbidden for currency rows |
| `ref_type` / `ref_id` | What produced the movement (quest, market sale, mail id…) |
| `counterparty_char_id` | `SET NULL` when that character is deleted; cannot equal `char_id` |

`trg_player_transactions_append_only` is a `BEFORE UPDATE` trigger that raises
`player_transactions is append-only`, so history cannot be rewritten to cover a dupe; corrections
are new rows.

**`DELETE` is not blocked, and this is deliberate:** SQLite cannot distinguish an application
`DELETE` from the cascade that runs when a character is removed, so a delete trigger would make
character deletion fail. The rule is therefore "no `UPDATE`, and no direct `DELETE` — rows leave
only through the character cascade", enforced by review until the ledger gains its own archival
policy.

## 3. World and progression

### `world_events`

`event_key` (content key), `world_id`, `kind` (`world_boss`, `invasion`, `festival`, `season`,
`anomaly`), `title`, `description`, `status` (`scheduled`, `active`, `resolved`, `cancelled`),
`payload_json` (must be a JSON object), `starts_at`, `ends_at` with `ends_at > starts_at`.

`idx_world_events_one_active` is a partial unique index on `world_id WHERE status = 'active'`:
**at most one active event per world**, even with two schedulers running. Events are content
state, not character state, so character deletion never touches them.

### `achievements` — per-character progress

Achievement *definitions* stay in the content packs alongside worlds, enemies and items, so
adding one remains a content change with type checking. This table stores only progress:

* `achievement_id` — the content key; unique per character via
  `idx_achievements_one_per_character (char_id, achievement_id)`.
* `category`: `general`, `combat`, `exploration`, `economy`, `social`, `collection`, `seasonal`.
* `progress` (`>= 0`), `target` (`> 0`) with `CHECK (progress <= target)` — progress is clamped
  at completion, never counted past it.
* `CHECK` ties unlock state to progress: `unlocked_at` is set exactly when `progress = target`.
* `CHECK (claimed_at IS NULL OR (unlocked_at IS NOT NULL AND claimed_at >= unlocked_at))` — a
  reward can only be claimed after the achievement unlocked, so `claimed_at` can never pay for
  something that was never earned.

### `leaderboards` / `leaderboard_entries`

A board is a computed snapshot **of characters**: `key` (`power`, `level`, `boss_damage`,
`pvp_rating`, `achievements`), `scope` (`global`, `world`, `season`), `world_id`, `season`,
`period_start`, `period_end`, `computed_at`.

* `idx_leaderboards_identity` is unique on `(key, scope, world_id, season, period_start)`, so the
  same board cannot be inserted twice for the same period. Empty strings rather than NULLs are
  used for the optional parts so the index actually collides.
* `CHECK` requires a `world_id` for world boards and a `season` for season boards.
* `leaderboard_entries` primary key `(leaderboard_id, char_id)`, unique `(leaderboard_id, rank)`
  — two characters can never share a rank — and both foreign keys cascade. Rebuilding a board
  deletes its entries and reinserts, which never touches characters.

**There is no guild scope or `guild_xp` key on purpose.** Entries are character rows, so a
"guild" board would have no way to say which guild it belongs to or to store a guild's score;
the enum would accept a board that cannot be populated meaningfully. Guild rankings will arrive
with their own storage and a new migration when the guild milestone needs them.

## 4. Ownership and cascade matrix

| Delete this | Effect |
|---|---|
| Character | The guild they lead (and its roster), the party they lead (and its members), their memberships in other guilds/parties, friendships on either side, received mail, achievements, leaderboard entries, ledger rows. Mail they sent is kept with `sender_char_id = NULL` |
| Guild | Its whole roster |
| Party | Its whole roster |
| Leaderboard | All of its entries |
| World event | Nothing else — it references no character |
| Achievement definition | Nothing in the database (definitions live in content) |

Cascade direction is chosen so that nothing can point at a character that no longer exists.
`tests/schema.test.ts` asserts `PRAGMA foreign_key_check` is empty after each deletion path.

### Enforced by the database

1. One guild per character and at most one owned guild; one party per character and at most one
   led party.
2. Leadership exists once, on the guild/party row.
3. One friendship row per pair, in either direction.
4. Roster size cannot exceed `member_limit` / `max_size`.
5. Mail gold cannot be negative, attachments must be a JSON array, and read/claim timestamps
   cannot precede creation.
6. Ledger rows cannot be updated and must be internally consistent.
7. One active world event per world.
8. Achievement progress is clamped to its target, unlock state matches it, and a claim cannot
   precede the unlock.
9. One entry per character per board and one character per rank.

### Enforced by the owning service, in one transaction (not expressible as a row constraint)

* **The leader holds a roster row.** `guilds.leader_char_id` and `guild_members` are separate
  tables; creating a guild, transferring leadership, and removing a leader must write both.
  (Deleting the leader's character is covered by the cascade, not by this rule.)
* **A guild or party row is not left leaderless by a roster edit** — the service transfers or
  disbands instead of deleting the leader's roster row.
* **A board is rebuilt atomically** — delete entries and insert the new ranking in one `tx()`.
* **Lowering `member_limit` / `max_size` below the current roster** is allowed by the schema and
  blocks new members until the roster shrinks; the service decides whether to warn or refuse.

## 5. Operating the migrations

```bash
npm run db:status      # 0001..0004 applied, nothing pending
npm run db:migrate     # upgrade an existing database in place
npm run db:rollback    # newest migration down (repeat to go further back)
```

All migrations are reversible **with data present**: the `down` sections drop dependent tables
(and triggers) in child-before-parent order, which is what SQLite requires when foreign keys are
on. That path is covered by the "rolls back cleanly even with data in the new tables" test. The
Postgres baseline has one down section that drops the same objects; `tests/postgres.test.ts`
rolls it back and reapplies it through `scripts/db.mjs`.

Adding the next table follows the same shape: a new numbered file with `-- +migrate up` and
`-- +migrate down`, a `CHECK` for every range, enumeration and shape, a unique or partial unique
index for every "only one" rule, `ON DELETE CASCADE` for owned rows, a trigger for every
count-based cap, and a test that inserts the forbidden state and expects the database to refuse
it.

## 6. What now reads these tables

Parties and friendships are served by `server/game/party.ts` and `server/game/friends.ts` through
`/api/party/*` and `/api/friends/*`. They rely on the rules above rather than re-checking them:
the one-party and one-pair guarantees come from the unique indexes, and a race that slips past a
service pre-check is refused by the database and translated into the same 409. Party joining is by
id from `GET /api/party/open` (there is no invitation table yet); a party only accepts members in
the world it was formed in, and the listing returns only parties with a free slot — nothing at all
while the caller is already grouped — so ids are never handed out for a party they cannot join.

The listing is paged like the mailbox and the market: one read carries the newest
`OPEN_PARTY_PAGE_SIZE` (20) rows, ordered `created_at DESC, id DESC`, and an older page comes from
`GET /api/party/open?before=<createdAt>:<id>`, the cursor the last row prints. The id is the
tiebreaker, so two parties formed in the same millisecond cannot hide one another at a page
boundary. Every read also returns `total`, the count of open parties in the world with a free slot,
so the panel can say "20 of 43 shown" instead of claiming the world holds only twenty. A cursor that
does not parse falls back to the newest page, and the answer for a grouped caller stays empty. No
migration: the index `idx_parties_world(world_id, status, created_at DESC)` already carries the
filter and the order, and paging reads the same rows as before.

Friend requests return one constant acknowledgement for every outcome: unknown name, new request,
duplicate, reverse request, already friends, blocked, or a declined pair. The friends view omits
pending *sent* requests for the same reason: a list that grows only for existing characters would
be an existence oracle, so the acknowledgement is the only feedback until the addressee answers.
Response to a request id is likewise identical whether the request is missing or addressed to
someone else.

The client mirrors those rules rather than second-guessing them: the Party panel reads `/api/party`,
`/api/party/open` and `/api/friends` on open, sends every action through the same endpoints and
refreshes from the server's answer, and renders no control for anything the server does not
expose (no invite, no pending-sent list, no block button). Committed party mutations also send a
`party` event to the characters they concern — the roster to members, `party: null` to whoever was
kicked or left — and friend changes send a nameless `friends` event. Both frames say no more than
"re-read your list", so an open panel reloads from `/api/party` and `/api/friends` rather than
trusting the event body. A change to the world's open-party listing sends a `parties` event with no
roster at all, so a solo player's Join list fills in without a Refresh. Each `party` event names the
character whose action caused it (`actorCharId`), so the client announces a kick, a disband or a
promotion it did not make — from whichever panel is on screen — and stays quiet about its own. A full or closed party never reaches
the client through the open listing, so the Join button only appears for parties that can take
the caller.

### Invitations, shared encounters and loot

Migration `0005_party_group_play.sql` adds six tables for the rest of milestone 19.

* **`party_invites`** — one pending invitation per party and character (unique), created by any
  member, naming its inviter and an absolute `expires_at`. Expired rows are swept whenever
  invitations are read, and an accepted invitation is consumed with every other invitation to the
  same character. Expiry must be after creation, and a character cannot invite themselves.
* **`party_encounters`** — exactly one row per party (`party_id` UNIQUE), holding the enemy's hit
  points, statuses, phase, telegraph, ability cooldowns and the group log. Hit points are sized when
  the first member engages (`partyEnemyHp`: base plus half again per extra member at that location)
  and never resized by later arrivals.
* **`party_encounter_participants`** — who is in the fight, how much damage they have done and when
  they joined; one row per character across all fights. This is the list the settlement pays.
* **`loot_rolls`**, **`loot_roll_eligible`**, **`loot_roll_votes`** — a drop with the rule it is being
  resolved under, the characters who may win it (frozen at the kill, so a late joiner cannot claim
  it), and their votes. An awarded roll must name a winner, a resolved roll must carry a timestamp,
  and votes are limited to need, greed or pass.

A participant's own `encounters` row stores the same enemy as a projection, refreshed from the shared
row at the start of every action and written back at the end. That is what lets one member's hit
move the other's health bar while keeping each member's cooldowns, statuses and log their own. The
shared row is authoritative and read for every combat view, so a stale projection cannot be shown.

Loot is never inserted into an inventory at the kill. Settlement writes a roll per drop: `leader`
awards the leader immediately, `round_robin` takes the next member in join order (counted from the
party's already-awarded round-robin rolls), and `need_greed` stays open until every eligible member
has voted. A need beats a greed, the winner among equals is chosen by the server, and a roll nobody
finishes is settled by the next read five minutes later, with silence counting as a pass. Experience
and gold are split from one pool (`partyShares`: plus 25% per extra member, divided evenly), so a
group is worth more in total than a solo kill but never per head.

A settled roll is readable after the fact through `/api/party` and `/api/party/spoils`. The record
is filtered by `loot_roll_eligible` before anything else, so a character who could not roll on a drop
never learns it existed. It keeps the newest twenty resolved rolls for thirty days, newest first, and
carries the winner or the unclaimed flag, the need/greed/pass groups apart from the members who did
not answer, and the server's stored `roll_values_json` for each contender. `partyView` also names
who takes the next round-robin drop, from the persisted cursor. Both reads are eager-pruned on call;
there is still no background job.

Leaving or being removed from a party detaches that character's encounter and participant row; the
rest of the group keeps fighting. A disband clears the shared row with the party (`ON DELETE CASCADE`
is not enough on its own because the per-character encounter copies are separate rows, so the service
deletes them in the same transaction).

### Guilds, vaults, missions and upgrades

Migration `0006_guilds.sql` adds the five tables milestone 20 needed on top of the milestone 3
structure (`guilds` and `guild_members` are unchanged):

* **`guild_invites`** — one pending invitation per guild and character (unique), with an absolute
  `expires_at` that must be after `created_at`. Expired rows are swept on every read, a re-invite
  refreshes the row instead of stacking one, and an accepted invitation is consumed. A character
  who is already in a guild is not told anything specific: the endpoint's answer is identical for
  an unknown name, a busy character and a delivery.
* **`guild_bank`** — one row per deposited stack, holding the complete `item_json` instance, so a
  withdrawal returns exactly what was deposited. `qty > 0` and a JSON check keep the vault to real
  items. Capacity is a slot count: the guild's level plus the Deep Vault upgrade, enforced by the
  service before a deposit.
* **`guild_bank_log`** — deposits, withdrawals, gold banked and treasury spending, with a snapshotted
  `char_name` so a deleted member still has an answer in the history. It is an audit ledger, so no
  row is ever deleted by age: the guild view carries the newest twelve movements plus the world's
  `logTotal`, and `GET /api/guild/log?before=` reads the rest one page at a time. The order is
  `at DESC, id DESC`, so two movements in the same millisecond keep a fixed place across a page
  boundary. The read requires guild membership, exactly like the view, so paging adds no
  visibility. No migration was needed.
* **`guild_missions`** — shared progress rows, one per mission per guild. A completed mission must
  carry `completed_at`. Completion pays guild experience (and sometimes gold) once, credits the
  member who finished it, and starts the next mission in the campaign.
* **`guild_upgrades`** — one row per purchased upgrade with its level, so the Deep Vault and Great
  Hall can be bought in levels. Their effects are real: bank slots and `guilds.member_limit` are
  recomputed from the level and the purchases, and the next insert is refused by the existing
  capacity trigger if the roster is full.

Ranks are not rows. `leader` is `guilds.leader_char_id`; the other three (`officer`, `member`,
`recruit`) live in `guild_members.rank` and their permissions are content
(`server/content/guilds.ts`). The service checks the permission on every request, and the roster
hierarchy (nobody changes or removes someone at or above their own rank, and only the leader makes
officers) is checked before the write. A leader cannot leave a guild standing: they hand leadership
over or disband, and the cascade removes the roster, invitations, vault, missions and upgrades.

Guild experience comes from missions only, so a guild cannot be levelled by grinding without ever
completing anything. Member kills are counted once per kill by whichever member landed it, inside
the combat transaction.

## 7. Deliberately not built yet

* No services, routes, WebSocket events or UI panels for mail, world events, achievements or
  leaderboard snapshots. The existing `/api/leaderboards` endpoint still computes from
  `characters` and `boss_damage` and is unchanged.
* Roster and friend events go only to the characters they concern. Changes to the world's open-party
  listing are announced world-wide, but only as "re-read the listing": the frame carries no roster,
  so it discloses nothing the public listing does not already show.
* Shared encounters are not simultaneous turns. Each participant resolves their own exchange with the
  group's enemy on their own action; the enemy's health, statuses and phase are shared, and the
  killing blow settles the group once. There is no aggro table, no initiative queue and no
  cross-location fight: a member in another location starts an ordinary solo encounter.
* There is no invitation list for the inviter and no way to cancel an invitation. The invitee's own
  window is the only place an invitation appears, and it lapses after ten minutes.
* This document records the Milestone 3 baseline. Later milestones added their own migrations and
tables: guild bank and missions (`0006`), the PvP ladder (`0007`), faction wars (`0008`) and raid
lockouts (`0009`). Those tables are documented with their gameplay milestones; the absence noted
here is historical, not a current gap.
* Achievement, world-event and leaderboard **definitions** remain content-pack data, not rows.
