# Milestone 3 — Persistent Data Model for Social, Mail, Ledger, World & Progression

Scope of this milestone was **storage only**: normalized tables, indexes, ownership rules,
constraint/cascade/rollback tests. No gameplay system was built on top of them, and nothing in
the running game reads or writes the new tables yet.

## 1. What was implemented

### Migrations (forward + reversible)

| File | Adds | Down section |
|---|---|---|
| `migrations/0002_social_schema.sql` | `guilds`, `guild_members`, `parties`, `party_members`, `friendships`, guild/party capacity triggers | Drops triggers and all five tables; restores `meta.schema_version = '1'` |
| `migrations/0003_mail_and_ledger.sql` | `mail`, `player_transactions`, append-only trigger | Drops trigger and both tables; restores version `2` |
| `migrations/0004_world_and_progression.sql` | `world_events`, `achievements`, `leaderboards`, `leaderboard_entries` | Drops all four; restores version `3` |

Eleven new tables, 26 new indexes (four partial, one of them uniquely partial), three triggers
and 53 `CHECK` constraints, counted from `sqlite_master` on the upgraded developer database.
`meta.schema_version` now tracks the migration number (`4`).

### Rules enforced by the database rather than by convention

* **One guild per character** (`guild_members.char_id` unique) and **at most one guild owned per
  character** (`guilds.leader_char_id` unique). Parties have the same pair of rules.
* **Leadership is stored once**, on the guild/party row. The roster has no leader flag and no
  leader rank, so the two records cannot disagree about who leads. The leader holding a roster
  row is a service rule (documented in `docs/08`), not a database one.
* **One friendship per pair in either direction** — `pair_low`/`pair_high` generated columns in
  sorted order, so A→B and B→A collide on one unique index.
* **No self-friendship and no self-trade** — `CHECK` constraints.
* **Roster caps are real** — `trg_guild_members_capacity` and `trg_party_members_capacity` refuse
  a member past `member_limit` / `max_size`; a column `CHECK` alone would only bound the limit.
* **Mail cannot carry negative gold**, must expire after it was created, and its attachments must
  be a JSON **array** — an object or a bare string is refused.
* **The ledger cannot be updated** — a `BEFORE UPDATE` trigger aborts, `balance_after` can never
  be negative, item rows must name a template and move in positive quantities, and no row may
  name its own character as counterparty. Rows leave only with the character cascade.
* **One active world event per world** — partial unique index, so two schedulers cannot start two
  invasions. Event payloads must be JSON objects.
* **Achievement progress is clamped at its target**, `unlocked_at` is set exactly when progress
  reaches it, and `claimed_at` cannot be set before the unlock.
* **Leaderboards rank characters**: one entry per character per board, one character per rank,
  and no guild scope/`guild_xp` key — the schema refuses a board it could not populate.

### Ownership and cascades

* A character owns its guild and party (and their rosters), its received mail, achievements,
  leaderboard entries and ledger rows — all cascade.
* A guild or party owns its roster — cascades from either side.
* Mail from a deleted sender **survives**: `sender_char_id` is `SET NULL` and `sender_name` keeps
  the display snapshot.
* World events belong to no character and are unaffected by character deletion.

## 2. Review pass before committing

A fresh-eyes audit of the first draft found five real gaps, all fixed here and covered by tests:

1. **Leadership had two owners.** `guilds.leader_char_id` and `guild_members.rank = 'leader'`
   could disagree, and an owner-column delete could destroy a guild whose roster leader was
   still online. Leadership now lives only on the guild/party row.
2. **One-owned-guild (and one-led-party) was not enforced.** Both foreign keys were plain
   indexes; they are now `UNIQUE`, so owning two guilds is impossible.
3. **`leaderboards` accepted a guild scope and a `guild_xp` key it could not represent** — entries
   are character rows with no guild column. Both values are gone, and the test asserts the
   refusal; guild rankings get their own storage in the guild milestone.
4. **`max_size` / `member_limit` did not cap the roster** — a party of 2 accepted three members.
   Capacity triggers now refuse the insert.
5. **`mail.items_json` and the JSON payload columns accepted any JSON value**, and
   `achievements.claimed_at` could be set without an unlock (a reward paid for nothing). Both are
   now type- and sequence-checked.

The rewrite happened before the first commit, with the three migrations rolled back on the
empty developer database and re-applied, so no applied checksum was edited in place.

## 3. Files

```
migrations/0002_social_schema.sql            new
migrations/0003_mail_and_ledger.sql          new
migrations/0004_world_and_progression.sql    new
tests/schema.test.ts                         new (16 tests)
package.json                                 tests/schema.test.ts added to `npm test`
tests/infra.test.ts                          migration tests made version-agnostic; the legacy
                                             adoption test now builds the real baseline schema
docs/08-DATA-MODEL-SOCIAL-AND-WORLD.md       new
docs/MILESTONE-3-REPORT.md                   new
docs/03-DATABASE-AND-CONTENT-SCHEMA.md       M3 table sketch
docs/05-QA-AND-TRACEABILITY.md               R33 updated, R64–R74 added
README.md                                    migration list
CONTRIBUTING.md                              migration example points at the next free number
```

No server, route, service or web file changed. The existing `/api/leaderboards` still computes
from `characters` and `boss_damage` exactly as before.

## 4. Tests

`tests/schema.test.ts` (16 tests) runs against a real SQLite database built by the real
migrations, with foreign keys enabled:

1. The three migrations apply in order; all eleven tables, all 26 indexes and all three triggers
   exist; `meta.schema_version` is `4`.
2. Re-running the migrations is a no-op.
3. Guild membership: duplicate rows rejected, one guild per character, roster row removed with
   its character, roster cleared when the guild is deleted.
4. Leadership is single-sourced: a second guild for the same leader is refused, a `leader` rank
   is refused, and the leader's roster row is an ordinary `officer` row.
5. Deleting a guild leader's character deletes the guild and its roster while other characters
   survive.
6. Guild value ranges, plus the member-limit trigger refusing the member past the cap.
7. Party membership: duplicate/one-party rejected, `ready` limited to 0/1, size column capped,
   disbanding one party leaves another intact.
8. The party capacity trigger refuses a third member in a party of two.
9. Friendships: canonical pair columns, reverse-direction collision, no self-friend, unknown
   state, pending-with-answer rejected, accepted pair still blocks a new row, cascade on delete.
10. Mail: empty subject, negative gold, invalid JSON and a non-array attachment payload rejected;
    unread query; sender deletion nulls the reference but keeps the mail and its name snapshot;
    recipient deletion clears the inbox.
11. Ledger: zero amount, negative balance, item without template, currency with template,
    negative item quantity and self-dealing rejected; `UPDATE` aborts; the running balance of the
    gold rows reconciles to `characters.gold`; rows go with the character.
12. World events: second active event per world rejected, different world allowed, unknown
    status/window/invalid JSON/array payload rejected, and a new event is allowed once the first
    is resolved.
13. Achievements: duplicate per character, progress past target, unlocked without reaching target,
    unlock before target, target 0, claim without unlock and claim before unlock all rejected;
    a claim after the unlock is accepted; cascade.
14. Leaderboards: duplicate character/rank, rank 0, array detail, world/season boards without
    their key, guild scope, unknown scope and unknown key rejected; duplicate board identity
    rejected; board and character cascades.
15. Full rollback with every new table populated: `0004 → 0003 → 0002 → 0001`, leaving only
    `schema_migrations`.
16. After deleting a character that participates in every system, `PRAGMA foreign_key_check`
    returns no rows and each dependent table is empty.

## 5. Verification results

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0, no problems |
| Formatting | `npm run format:check` | exit 0 |
| Tests | `npm test` | **60 / 60 pass, 0 fail** (44 before, 16 new) |
| Upgrade the developer database in place | `npm run db:migrate` | `applied: 0002, 0003, 0004` |
| Migration status | `npm run db:status` | `current 0004`, `pending []`, `upToDate true` |
| Referential integrity | `PRAGMA foreign_key_check` | `[]` (no violations) |
| Storage integrity | `PRAGMA integrity_check` | `ok` |
| Schema objects | `sqlite_master` | 11 tables, 26 new indexes, 3 triggers, 53 `CHECK`s |

The schema suite and the adoption test use in-memory databases, so `data/multiverse.db` is only
touched by the explicit `db:migrate` run; its existing accounts and characters were preserved
across the upgrade (the exact row counts drift as smoke runs add players, so they are deliberately
not quoted here).

## 6. Limitations (recorded, not hidden)

* **No gameplay.** There is no guild/party/friend/mail/event/achievement service, route,
  WebSocket event or UI. Creating a guild, inviting a player or sending mail is not possible yet.
* **`/api/leaderboards` is unchanged** and does not read the new snapshot tables.
* **Achievement, world-event and leaderboard definitions are content**, not database rows.
* **No guild ranking, guild bank, PvP ladder, raid lockout or seasonal payout tables.** Guild
  ranking needs guild-owned leaderboard rows, which the current character-keyed entries cannot
  express; that arrives with the guild milestone.
* **Two rules are service-enforced, not database-enforced:** the leader must hold a roster row,
  and a board must be rebuilt atomically. Both are listed in `docs/08` §4.
* **The ledger trigger blocks `UPDATE` only.** `DELETE` stays available so character deletion can
  cascade; application code must never delete ledger rows directly, which is enforced by review.
* **No data migration of existing rows**: the new tables start empty, which is correct because
  no prior feature stored this data.

## 7. Next

Milestone 4 can build the first of these systems on solid storage — most naturally parties and
friends (small, self-contained, testable through HTTP + WebSocket) or mail, since the ledger it
will feed already has its integrity rules in place. Whichever comes first, it should:

1. Add routes and validation using `server/validate.ts` schemas and the existing `tx()` helper.
2. Never trust client ids for ownership; derive the actor from the session.
3. Add the corresponding traceability rows and extend the smoke test.
