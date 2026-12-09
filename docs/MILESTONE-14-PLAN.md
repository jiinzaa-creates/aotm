# Milestone 14 Plan — Closed Beta (M29)

**Goal:** an operator can see how a beta cohort moves through the first hour and whether the numbers
the balance pass assumed still hold, without adding analytics infrastructure or collecting personal
data.

## 1. Scope

| Part | What it must do |
|---|---|
| Telemetry | Record eight player milestones at single server-side points, in a bounded append-only table, with a retention limit |
| Onboarding funnel | Count distinct accounts per ordered step over a window, with conversion and drop-off |
| Balance sweep | Report levels, fights and the economy as plain aggregates an operator can reproduce |
| Delivery | Admin-only endpoint, a Control room tab, and a terminal report |

Out of scope: a third-party analytics service, client-side tracking, session replay, per-item economy
telemetry, A/B tests, statistical models and exports to a warehouse.

## 2. Design

**Closed event set.** `TELEMETRY_EVENTS` is a frozen list of eight names. `track()` refuses anything
else, so the table cannot grow a new shape without a code change and a review. Each event has one
home: register, character creation, `beginEncounter`, `performAction`, `grantXp`, `claimQuest` and
`travel` (only on a world change). No route records telemetry inline where a game module already has
the chokepoint.

**Bounded row.** `char_ref` and `user_ref` are opaque ids; there are no foreign keys, so a deleted
account keeps the funnel counts it contributed. `props` is limited to eight short snake_case keys,
80-character strings, finite numbers and booleans, and a 512-byte serialised bag. The table repeats
the name and bag limits as CHECK constraints, so a hand-written insert is bound too.

**Privacy by construction.** No name, e-mail, IP, chat text or password enters a row, and nothing in
the report resolves an id to an account. A write failure logs `telemetry_write_failed` and is
swallowed: the game action has already succeeded.

**Retention.** `TELEMETRY_RETENTION_DAYS` (default 90, 1–3650) plus a six-hour sweep. A beta table
that never shrinks is a liability, not a dataset.

**Funnel over accounts.** Each step counts `DISTINCT user_ref` in the window. The steps are ordered,
not nested: a player who reached step 4 without step 3 still counts at step 4. Conversion is the share
of the previous step; drop-off is the difference. This is stated in the UI because the alternative
reading (strict subset) would be wrong.

**Balance as counts.** Level bands, fight starts, wins, losses, win rate, gold total and average, open
listings — one aggregate each, no scoring. A small sample looks small, and the report says so.

**Delivery.** `GET /api/admin/beta?days=` behind `adminChar` with a 1–90-day clamp, a Beta section in
the Control room, and `npm run beta:report` using the same `betaOverview`, so the terminal and the UI
cannot disagree.

## 3. Acceptance criteria

1. A new account that creates a character, wins a fight, levels and turns in a quest appears in the
   funnel at each step, and the count is distinct accounts, not events.
2. A row outside the window is excluded; a zero or oversized window clamps to 1 and 90 days.
3. An unknown event name or an oversized property bag is refused, and a long string is cut, not
   stored whole.
4. Pruning deletes only rows older than the retention window.
5. A player calling `/api/admin/beta` gets `403 admin_required`; an admin gets seven steps and six
   level bands on a real server.
6. `npm run beta:report` prints the same aggregates on a migrated database, empty or populated.
7. `0014` applies, rolls back and reapplies on both SQLite and Postgres; the schema and schema-version
   tests track the new version.

## 4. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Telemetry writes slow a hot path | One small insert per milestone, not per round; combat and quest paths already write several rows |
| A telemetry failure breaks play | Write is wrapped; failure is logged and ignored |
| Personal data leaks into props | Allow-list of primitive shapes, short text, a closed event set, and a privacy review of every call site |
| The funnel is misread as strict retention | Labelled as ordered steps in the endpoint, the UI and the docs |
| Table growth | CHECK-bound rows plus a configurable retention sweep |
| A second game process | Counters are in the database, not process memory, so the report is shared; a gateway has no telemetry of its own |

## 5. Verification plan

- New `tests/beta.test.ts`: the row and its bounds, the refused name, funnel counts and conversions,
  the window, clamping, balance blocks, band coverage and pruning.
- `tests/schema.test.ts`: `0014` in the ordered list, the table, `schema_version = 14`, CHECK refusals
  and the extra rollback step.
- `tests/postgres.test.ts`: the table after `0014`, version `14`, a CLI rollback that drops it and a
  reapply that restores it.
- `tests/admin-ops.test.ts`: player `403`, admin report shape on a live server.
- Full gate: typecheck, lint, format, tests and build. Manual QA step 21 in
  [06-QA-SCRIPT.md](06-QA-SCRIPT.md).
