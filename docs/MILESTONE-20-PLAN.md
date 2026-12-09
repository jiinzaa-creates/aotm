# Milestone 33.1 — House names and guestbooks (plan)

A house can carry a player-chosen name, and visitors can leave one short note. The owner sees who
signed and what they wrote.

## Model

**The name is player data.** `houses.name` holds the chosen name, empty until the owner sets one.
The display name falls back to the house type, so every existing house keeps a sensible title. The
name is 1–40 characters after trimming and collapsing spaces; control characters become spaces.
Only the owner can rename.

**The guestbook is public.** `house_guestbook` holds one row per visitor per house: the visitor's
character id and name snapshot, a note of 1–160 characters and the time. A second note from the
same visitor replaces the first, so a visitor cannot fill the book. The owner cannot sign their own
book. The view shows the newest 25 entries and the total count.

Rows cascade with both characters: deleting the owner removes the house and its book; deleting a
visitor removes their note.

## Rules

- A house must exist before it can be named or signed.
- A rename is owner-only and needs 1–40 characters.
- A note needs 1–160 characters; the owner answers `own_guestbook` on their own house.
- The guestbook is read-only in the API; it has no edit or delete route.
- No name, note or visit changes a character stat.

## Sub-milestones

| Step | Work | Done when |
|---|---|---|
| M33.1.1 | Migration `0020` (both engines), housing constants, service | `validateContent()` passes; schema suites expect `0020` |
| M33.1.2 | Rename and sign services with `tests/housing.test.ts` cases | Name, visitor view, one-note-per-visitor and refusals proven |
| M33.1.3 | `POST /api/house/name`, `POST /api/house/visit/:name/guestbook`, API test | Live drill on a test-mode server |
| M33.1.4 | Housing panel: name field, owner guestbook, visit note form | Panel built and viewed in the browser |
| M33.1.5 | Docs: report, roadmap, traceability, schema, QA script, README | Gate green |

## Acceptance criteria

- A new house shows its type name; the owner can rename it and a visitor sees the chosen name.
- Another character cannot rename the house.
- A visitor can leave one note; the owner sees the visitor name, note and time.
- A second note replaces the first, and the owner cannot sign their own book.
- Empty or over-long names and notes are refused.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`, `npm run build` pass.

## Out of scope

- A visit counter, a guestbook reply, a delete or report control.
- Searching houses by name or a public house directory.
- A private guestbook or a per-entry privacy setting.
