# Milestone 33.1 — House name and guestbook (report)

Status: ✅ shipped. A house owner can name the house, and visitors can leave one short note that
the owner sees with the visitor's name and time. No stat effect and no gold.

## 1. What shipped

| Part | Detail |
|---|---|
| Schema | `migrations/0020_house_guestbook.sql` and `migrations/postgres/0020_house_guestbook.sql`: `houses.name` (default `''`, `CHECK length <= 40`), `house_guestbook` with `UNIQUE(house_char_id, visitor_char_id)`, a 1–160 note check, both foreign keys cascading, `idx_house_guestbook_house`, and schema version 20. Both files have a down section |
| Content | `server/content/housing.ts`: `MAX_HOUSE_NAME = 40`, `MAX_GUESTBOOK_NOTE = 160`, `GUESTBOOK_VIEW_LIMIT = 25` |
| Service | `server/game/housing.ts`: `renameHouse()` and `signGuestbook()`; `cleanHouseName()` and `cleanNote()` trim, collapse whitespace and strip control characters; `houseFor()` and `visitHouse()` return `guestbook`, `guestbookCount`, the display `name` and `typeName`; audit events `house.rename` and `house.guestbook.sign` |
| Rules | Only the owner renames; a character without a house gets `no_house`. A name is 1–40 characters and falls back to the type name when empty. A note is 1–160 characters; the owner cannot sign their own book (`own_guestbook`); one row per visitor per house, so a second note replaces the first. The view returns the newest 25 notes plus the total |
| API | `POST /api/house/name` (10/min) and `POST /api/house/visit/:name/guestbook` (20/min), with `houseNameSchema` and `guestbookNoteSchema` |
| Client | The Housing panel has a **House name** field and **Rename**, the title shows the chosen name with the type in the kicker, and an owner **Guestbook** section lists visitor, note and time. A visit shows the name, type and guestbook, and a **Leave a note** form for another character's house; the owner sees **This is your own guestbook** instead |
| Docs | This report, `MILESTONE-20-PLAN.md`, the roadmap row 33, traceability `R188`–`R190`, the schema doc 0020 section, the infrastructure §5.7, the QA script step 30, the README section and suite list |

## 2. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **248 pass, 0 fail** (50.3 s) |
| `npm run build` | exit 0 (434.76 kB JS / 122.25 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |

The housing suite gained two tests (**13 pass**): an owner rename with a cleaned and bounded name,
a visitor seeing it, a homeless character and a blank or long name refused; and a guestbook with a
note for the owner, a replacement that keeps one row, the owner's own book, an unknown owner, a
homeless visitor and a bad note refused, plus the audit row. The schema suite expects `0020`, the
`name` column, `house_guestbook` and `idx_house_guestbook_house`, and gained a bounds and cascade
test; the Postgres suite rolls back `0020`, confirms the guestbook and the name column are gone
while `boss_damage.world_id` and the housing tables survive, then reapplies it. The API suite
gained a subtest for `no_house`, a long name, an unknown owner and an empty note.

## 3. Live drill

Two accounts on one dev server with migration 20 applied:

- Riftwalker bought a Lodging Room, renamed it **The Rift Nook**; Emberhand bought an Estate and
  named it **Ember Rest**.
- Emberhand signed Riftwalker's book: `The lamp is a good touch.` Riftwalker's `GET /api/house`
  returned `name: "The Rift Nook"`, `typeName: "Lodging Room"`, `guestbookCount: 1` and the note
  with the visitor name.
- Riftwalker signing their own book answered `400 own_guestbook`.
- Riftwalker visited Emberhand: `Ember Rest`, `Estate`, empty book; signing answered
  `Your note is in the guestbook.` and Emberhand's owner view then showed `Riftwalker` and
  `A fine estate.`
- Browser: the Housing panel showed the chosen name, the type kicker and the guestbook note; the
  visit view showed **Ember Rest**, the note form, and the signed note after **Sign**. Screenshots:
  `docs/assets/m34-housing-guestbook.png` and `docs/assets/m34-housing-visit-note.png`.

## 4. Limits

- The guestbook is public to any signed-in character who knows the owner's name; there is no block
  list, report flow or moderation. A note is plain text, not markup.
- The owner cannot delete a note; only the visitor can replace their own.
- The view shows the newest 25 notes; older notes stay in the table but are not listed.
- The name is not unique, so two houses can share a name. Visits still use the owner's character
  name.
