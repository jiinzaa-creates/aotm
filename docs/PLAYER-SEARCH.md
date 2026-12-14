# Player search

Batch 51 adds a name search and a public profile card. Before it, every social
door asked for an exact name: whisper, friend request, profile, block, guild
invite. A player who half-remembered a name had nothing to go on.

No migration was needed. The search reads `characters`, `guilds` and
`guild_members`; a report writes one `audit_log` row.

## Search

`GET /api/players/search?q=<fragment>&limit=<n>` — signed in, 30 requests a
minute per character.

- The match is a substring of the folded name, so `ash` finds `Ash Warden` and
  `Bramble Ash`. Case does not matter.
- `%` and `_` are escaped, so a query is a name fragment and never a wildcard.
- Fewer than two letters returns no rows and a note that says why. One letter
  matches half the world and invites a scrape.
- `limit` is 1–20, default 12. `total` says how many matched, counted after
  the blocked-by-them exclusion, so a hidden blocker is never in the number.
- Order is exact name, then prefix, then substring; power breaks a tie, and the
  folded name then the character id end the order. Two identical searches
  return the same rows in the same order, whatever the page size.
- When more names match than the limit shows, `note` says it plainly:
  “Showing the first 12 of 15. Add a letter to narrow it.” A full answer says
  “15 matches.” and an empty one says no character matches.
- The answer carries name, species, level, power, prestige, guild and the public
  avatar. It never carries gold, account id, e-mail, world, location, equipment
  or session state.

## Profile card

`GET /api/profile/:name` now also returns `guild: { name, tag } | null`. The
card shows species, level, power and guild. Name and tag only: a guild's
treasury and roster stay private.

## Doors from a card

Every result and the profile modal open the systems that already exist:

| Door | Route | Note |
| --- | --- | --- |
| Profile | `GET /api/profile/:name` | public facts above |
| Friend request | `POST /api/friends/request` | one constant acknowledgement for every outcome |
| Block | `POST /api/friends/block` | replaces a friendship; the blocked player is not told |
| Report | `POST /api/players/report` | `{ name, reason, note? }`, reasons: harassment, spam, scam, cheating, name, other |

## Reports

A report is a request to look, not a verdict. It writes one `audit_log` row with
the reporter, the target, the reason, the note and the time — nothing else.

- Five reports per character per ten minutes.
- A real character, an unknown name and a character who blocked you get the same
  answer, so a report cannot test who exists.
- Reporting yourself is refused (`400 self_report`). The target is never told.
- `GET /api/admin/reports` lists the newest reports for an admin. The Admin →
  Players tab shows the same list: when, who reported, the target, the reason
  and the note. A player receives `403 admin_required`.

## Limits

- Search: 30 per minute per character.
- Reports: 5 per ten minutes per character.
- Both routes also count against the standing per-user and per-IP limits.

## Tests

`tests/playersearch.test.ts` starts a real server and three real accounts:

- `ash` finds both matching names and not a third, in either case;
- `%`, `_` and `ash%` match nothing, so a query is not a wildcard;
- a card has exactly the public keys, and no gold, account, world or location;
- the profile carries the guild badge, and a character with no guild says null;
- a friend request, a block and a report by the returned name each land in their
  existing list;
- an unknown name and a real name get the same report answer;
- a crowded search shows the limit, says how many it shows of how many matched,
  keeps one stable order and keeps the exact name first at every limit;
- a hidden blocker is absent from the rows and from `total`;
- one match, no match and a full answer each read correctly;
- the 31st search in a minute and the 6th report in ten minutes return `429`;
- an admin reads the report list and a player gets `403`.
