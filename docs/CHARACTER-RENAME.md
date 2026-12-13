# Character rename — "A new name, same legend"

Batch 57, migration `0045_character_rename`.

## The promise

A rename is free. The Mirror is free and unlimited, so a name is too: no gold,
no item, no token, no paid skip. What a name costs is time and memory.

- The first change is immediate.
- After a change, the next one waits 30 days. The server owns that clock; the
  panel only renders the date it was given.
- A change of letters only — `Ash` to `ash` — is a restyle, not a new name. It
  is always allowed and does not spend the 30 days.
- Repeating the exact same name is refused as a no-op.
- The name you leave is reserved to you permanently. Another character asking
  for it gets exactly the answer a live name gets, so the door never says who
  used to be called what. You may return to your own former name after the
  same 30-day wait.

## Why the reservation exists

A name carries a reputation. Without a reservation, a player could rename, let
someone else take the old name, and that stranger would inherit the trust the
old name earned. The reservation also composes with Batch 44 tombstones:

- A deleted account writes a tombstone for its username, its current character
  names, and now every name those characters vacated.
- `validateCharacterName` asks the live table, the tombstone table and the
  rename history, and answers every "no" with the same `409 name_taken` and the
  same sentence.

## Storage

`character_name_history` — one row per (character, folded name) that was left:

| column | meaning |
| --- | --- |
| `char_id` | the character the name belonged to (cascades with it) |
| `name_lower` | the folded name, the reservation key |
| `name` | the display spelling at the time it was left |
| `renamed_at` | server milliseconds |
| `source` | `player` or `admin` |

`character_rename_state` — one row per character that has renamed or flipped the
profile switch:

| column | meaning |
| --- | --- |
| `char_id` | primary key |
| `last_renamed_at` | the player cooldown stamp; null until the first change |
| `show_former_name` | the opt-in profile line, `0` by default |
| `updated_at` | server milliseconds |

The cooldown is a stamp rather than a derived `MAX(renamed_at)`, so an operator
rename can write history without moving or resetting the player's clock.
`tests/rename.test.ts` asserts that.

## What changes and what does not

Inside one transaction the rename:

1. re-validates the name through `validateCharacterName(name, excludeId)`, the
   same function creation and the operator sheet use;
2. updates `characters.name` and `characters.name_lower`;
3. records the old name in `character_name_history` with source `player`;
4. stamps `last_renamed_at`;
5. writes `character.rename` with `oldName`, `newName`, `source` and
   `caseOnly`.

An operator rename does steps 1–3 and writes the same `character.rename` row
with source `admin`, and also keeps its `admin_player_profile` row. It does not
touch the clock.

Nothing else is written. Friendships, blocks, guild membership, party
membership, market rows, mail, loadouts and the ledger are keyed by character
id, so they follow the character unchanged. Display names are read live from
`characters.name`.

Historical text keeps the name it was written with: `mail.sender_name`,
`chat.author_name`, `market.seller_name` and the guild bank log are snapshots.
A letter sent before the change still shows the old name. That is intentional —
the text is history, not a lookup.

## The public profile

`GET /api/profile/:name` returns `formerName` only when the owner switched the
line on. `POST /api/character/formerly {show}` is the switch; it is persisted in
`character_rename_state.show_former_name` and is off by default. No notice, no
chat line and no mail is sent when it changes.

Player search reads `characters.name_lower` only, so a former name finds nobody
and confirms nothing. The operator player list also searches
`character_name_history`, and `GET /api/admin/players/:id` returns each
character's `nameHistory` with dates and sources.

## Routes

| method | path | notes |
| --- | --- | --- |
| `GET` | `/api/character/rename` | server availability: `canRename`, `nextRenameAt`, `cooldownDays`, `formerName`, `showFormerName` |
| `POST` | `/api/character/rename` | `{name}`; 8 attempts per 5 minutes, refusals included |
| `POST` | `/api/character/formerly` | `{show}`; the opt-in profile line |

## Tests

`tests/rename.test.ts` covers the happy path with history and audit, the
case-only restyle, the 30-day refusal, the owner returning to a former name,
every validation refusal including the identical `name_taken` sentence, the
operator rename and its untouched clock, friends/blocks/guild/mail/whisper by
id, old-name mail and whisper answers, the opt-in profile line, search by a
former name finding nobody, the operator search and history, the account-delete
tombstones for current and former names, and the rate limit.
