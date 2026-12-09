# Milestone 14 Report — Closed Beta (M29)

**Status:** ✅ implemented and gated. Beta telemetry records eight player milestones in a bounded,
non-personal table; the onboarding funnel, a balance sweep and daily activity are available to an
admin through `GET /api/admin/beta`, the Control room and `npm run beta:report`. No game rule and no
existing DTO field changed.

## 1. What shipped

| Area | Implementation |
|---|---|
| Table | `0014_beta_telemetry` (SQLite and Postgres): `telemetry_event(at, name, char_ref, user_ref, props_json)` with CHECK limits on name and bag length, three indexes, and `meta.schema_version = '14'` |
| Event set | `server/game/telemetry.ts`: eight closed names, `track()` writes one row, `boundProps()` keeps at most 8 keys of ≤80-character text, numbers and booleans inside a 512-byte bag, `pruneTelemetry()` deletes rows past the retention window |
| Hook points | register (`account_created`), character creation (`character_created`), `beginEncounter` (`encounter_started`), `performAction` (`combat_victory`/`combat_defeat`), `grantXp` (`level_up`), `claimQuest` (`quest_claimed`), `travel` (`world_entered`, only when the world changes) |
| Funnel | `onboardingFunnel()`: seven ordered steps, distinct accounts in the window, conversion from the previous step and drop-off |
| Balance sweep | `betaOverview().balance`: six level bands, fight starts, wins, losses, win rate, gold total and average, open listings |
| Activity | Distinct accounts with an event per day, grouped by integer day so SQLite and Postgres agree |
| Endpoint | `GET /api/admin/beta?days=` behind `adminChar`; `days` clamps to 1–90 (default 14); a player gets `403 admin_required` |
| Operator UI | Admin → **Beta**: funnel bars with conversion, a balance card row, level bands and daily activity, in a 7/14/30-day window |
| Terminal | `npm run beta:report [-- days]` prints the same aggregates; the empty-database run is shown below |
| Retention | `TELEMETRY_RETENTION_DAYS` (default 90, 1–3650) and a six-hour sweep in `server/index.ts` |

## 2. Funnel steps

| # | Step | Event | Where it is recorded |
|---|---|---|---|
| 1 | Account created | `account_created` | `POST /api/auth/register` |
| 2 | Character created | `character_created` | `POST /api/characters` |
| 3 | First fight | `encounter_started` | `beginEncounter` (every kind, one row per fighter) |
| 4 | First win | `combat_victory` | `performAction` settlement |
| 5 | Level 2 reached | `level_up` | `grantXp`, once per level-up action |
| 6 | First quest turned in | `quest_claimed` | `claimQuest` after the transaction |
| 7 | Second world reached | `world_entered` | `travel`, only when `to.worldId !== from.worldId` |

Each row counts distinct accounts; the steps are ordered, not nested, and the endpoint, the UI and the
QA script all say so.

## 3. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **183 pass, 0 fail** (77.9 s) |
| `npm run build` | exit 0 (415.12 kB JS / 118.21 kB gzip; 57.21 kB CSS / 11.33 kB gzip) |
| `npm run beta:report -- 7` | runs on a migrated empty database and prints the funnel, bands, combat and activity sections |

New suite `tests/beta.test.ts` — **9 pass**: a tracked row keeps its ids and a bounded bag (long text
cut to 80, number rounded, nested object and invalid key dropped); `boundProps` alone does the same;
an unknown event name writes nothing; the funnel counts distinct accounts in order with 66.7% and 50%
conversions and correct drop-off; rows outside the window are excluded; the report clamps 0 to 1 and
365 to 90 days, counts fight starts, wins, losses, a 66.7% win rate and one activity day; level bands
cover 1–4, 5–9, 10–19, 20–29, 30–39 and 40+ exactly once; pruning removes one old row and keeps the
young one; every funnel step is a known telemetry event.

Extended coverage:

- `tests/schema.test.ts`: `0014` in the ordered migration list, `telemetry_event` in the table list,
  `schema_version = 14`, an oversized event name and a 600-character bag refused by the table, and a
  fourteen-step rollback chain ending in `0001`.
- `tests/postgres.test.ts`: health reports migration `0014`; the table exists; a CLI rollback drops
  `telemetry_event` while the quest channel from `0013` still accepts an event; `migrate` restores the
  table and the version list.
- `tests/admin-ops.test.ts`: a player is refused `/api/admin/beta` with `403 admin_required`; an admin
  gets seven funnel steps, at least two counted accounts, six level bands and a clamped one-day window
  on a real server.

## 4. Limitations (stated, not hidden)

1. **Eight milestones, not a behavioural record.** Session length, deaths per fight, item usage,
   purchase funnels and UI drop-off are not captured. A richer funnel needs more hook points and a
   privacy review, not a different table.
2. **Per-window counts, not true cohorts.** A step counts accounts active in the window, regardless of
   when they started. Week-one retention is not computed; the daily active list is the only
   time-shaped figure.
3. **Balance is a snapshot.** Level bands and gold are current state, not history. A character that
   levels past a band leaves it, and there is no per-level death or time-to-level statistic.
4. **The funnel can be non-monotonic.** Steps are ordered, not nested: someone who enters a second
   world without turning in a quest counts at step 7 and not at step 6. The report labels this, but a
   reader who expects strict retention will misread it.
5. **One game process for writes.** The rows live in the shared database, so a report from any process
   sees them, but a gateway process records no telemetry of its own.
6. **Empty windows look broken.** With no traffic the report prints zeros, as the recorded run shows;
   it does not distinguish "no players" from "nobody reached this step yet".
7. **No delivery.** The report is pull-only: no scheduled e-mail, webhook or dashboard. M30 owns that.
8. **No browser check.** The Beta tab was compiled and type-checked but not opened in a browser in
   this environment. Its layout is unverified; QA step 21 covers it manually.
9. **Retention is a sweep, not a guarantee.** A row can outlive the window by up to six hours, and
   direct SQL can add or remove rows. The table is an operational aid, not evidence.

## 5. Files

New: `server/game/telemetry.ts`, `server/game/beta.ts`, `migrations/0014_beta_telemetry.sql`,
`migrations/postgres/0014_beta_telemetry.sql`, `scripts/beta-report.mjs`, `tests/beta.test.ts`,
`docs/MILESTONE-14-PLAN.md`, `docs/MILESTONE-14-REPORT.md`.

Changed: `server/routes.ts` (`account_created`, `character_created`, `/api/admin/beta`, clamped alert
window), `server/game/combat.ts`, `server/game/progression.ts`, `server/game/quests.ts`,
`server/game/world.ts` (hook points), `server/config.ts` (`TELEMETRY_RETENTION_DAYS`),
`server/index.ts` (retention sweep), `server/http.ts` (security headers are one constant, not a
per-request object), `server/game/alerts.ts` (internal constants), `web/src/panels/Admin.tsx`,
`web/src/types.ts`, `web/src/styles.css`, `tests/schema.test.ts`, `tests/postgres.test.ts`,
`tests/admin-ops.test.ts`, `package.json`, `.env.example`, `README.md`, `docs/04`, `docs/05`, `docs/06`,
`docs/07`, `docs/OPERATOR-TOOLS.md`.

## 6. Review notes from M27 and M28

- `/api/admin/alerts` now returns the window the rules actually used. It previously echoed the raw
  query value while the rules clamped it, so `?window=1` reported 1 minute and counted 5.
- The security headers are built once at module load instead of on every response. Production still
  gets HSTS; development does not.
- M27's profiler and the compressed-asset cache were left as they were: both are already bounded and
  each field is read by the metrics endpoint or a test.

## 7. Next

M30 — production release: deploy pipeline, backups, monitoring and a status page. The M26–M29
measurement, alert, report and load-test tooling is the operational base that release work starts
from. The M28 external pentest is still outstanding.
