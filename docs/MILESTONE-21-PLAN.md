# Milestone 35 — World cadence (plan)

A world opens on a date and stays open. The calendar runs one window every six weeks, so a new
world is a content record plus a window, not a migration. A world whose window has not arrived
refuses entry from another world; a character already inside keeps playing.

## Model

**One window per world.** `server/content/cadence.ts` holds `CADENCE_DAYS = 42`, an epoch (the
window of the newest world) and one window number per world. A window's date is
`epoch + window × 42 days`, so the calendar is arithmetic, not a table of dates. Windows are
consecutive: a skipped six-week step is a content error and refuses to boot.

**The database holds the operator's word.** Migration `0021` adds `world_windows` with
`opens_at` (when the world really opens) and `scheduled_at` (the content window). A row is seeded
on first read. A deploy that moves a window moves `scheduled_at`, and moves `opens_at` only while
the world is still on its schedule; an operator change stays in force.

**A closed world is a travel gate, not a lockout.** `travel()` refuses a move into another world
whose window has not arrived (`403 world_closed`) and says the date and the wait. Travel inside the
current world is untouched, so a character who is already there is never trapped.

**The calendar is public to players.** `GET /api/cadence` returns every window with its date, its
state, the open count and the next window on the grid. The map shows the same data: a closed card
names its opening date and offers no Travel button, and a **World calendar** panel lists the
windows.

**Operators can move a window.** An admin can open a world now, hold it for a number of hours, or
put it back on the schedule. Each action writes an audit row and returns the new calendar.

## Rules

- A window is a whole number; windows are unique and consecutive across worlds.
- Every world has exactly one window, and every window names a real world.
- A world with no window row is not blocked; the power gate still applies.
- A hold is 1 to 720 hours. A refused action writes nothing.
- A window changes no character stat and no gold.

## Sub-milestones

| Step | Work | Done when |
|---|---|---|
| M35.1 | Content `server/content/cadence.ts`, boot validation, migration `0021` (both engines) | `validateContent()` passes; schema suites expect `0021` |
| M35.2 | Service `server/game/cadence.ts`, travel gate, `tests/cadence.test.ts` | A held world refuses entry, local travel works, the calendar and the operator actions are proven |
| M35.3 | `GET /api/cadence` and three admin routes with validation and rate limits | Live drill on a test-mode server |
| M35.4 | Map: closed cards, the **World calendar** panel and the admin buttons | Panel built and viewed in the browser |
| M35.5 | Docs: report, roadmap, traceability, schema, infrastructure, QA script, README | Gate green |

## Acceptance criteria

- The catalog is valid: one window per world, consecutive six-week steps, a real epoch and a
  headline of 1–80 characters.
- Every shipped world is open now, and the next window is on the six-week grid.
- A held world refuses travel from another world with `world_closed` and the date; travel inside
  that world still works; a reset opens it again.
- The calendar reports the open count, the next window and any world that waits.
- Opening a world now, holding it and resetting it are admin-only, audited and change no stat.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`, `npm run build` pass.

## Out of scope

- A large new world. The plan shipped the schedule; one small world (**The Glass Coast**: a hub,
  four more locations, a boss, two quests and a door from Nexus Plaza) followed so the closed state
  and the next release appear in normal play.
- Automatic content delivery, a deploy hook or a scheduled job that publishes a world.
- A countdown banner in the header, push notifications or e-mail.
- Closing a world to the characters already inside it.
