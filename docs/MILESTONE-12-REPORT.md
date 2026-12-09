# Milestone 12 Report — Performance Pass (M27)

**Status:** ✅ implemented and gated. The hot read path now reports its own query cost, compresses
its payloads, answers conditional requests, and keeps the 200-socket load test green. No game rule
or DTO field changed.

## 1. What shipped

| Area | Implementation |
|---|---|
| Query profiling | `server/profiling.ts` records every `all`/`one`/`run`/`readAll`/`readOne` call from `server/db.ts`, grouped by normalised SQL and bounded at 200 statements. `GET /api/metrics.queries` returns totals, average, maximum, slow count and the top ten statements. |
| Slow-query log | A statement at or above `SLOW_QUERY_MS` (default 100 ms) emits one `slow_query` warning per statement per five seconds with its duration and normalised SQL; the redacting JSON logger is used, so no parameter value appears. |
| Payload compression | `server/http.ts` gzips API JSON over 1 kB and static text/JS/CSS/JSON/SVG over 1 kB when `Accept-Encoding` allows it, with `Vary: Accept-Encoding`. Compressed assets are cached by path and validator. |
| Cache headers | Static files carry a weak `ETag` and answer `304`; hashed assets keep the immutable one-year cache; the HTML shell stays `no-cache`. `/api/bootstrap` gets `public, max-age=300` and `ETag: "bootstrap-<content version>"`. Personal endpoints stay `no-store`. |
| State trimming | `buildState` reads discoveries and presence once and reuses them for `location`, `nearby` and `onlineCount`; a test now holds `/api/state` under 24 kB uncompressed. |
| Load test | `npm run load:gateway` unchanged: 200 sockets, three connect/close cycles, then a comparison with baseline. |

## 2. Measurements

Payload measured at a fresh level-1 character on the Hub of the Verdant Frontier:

| Response | Raw | gzip | Ratio |
|---|---|---|---|
| `GET /api/state` | 16.7 kB | 5.5 kB | 3.1× |
| `GET /api/bootstrap` | 14.5 kB | 5.1 kB | 2.9× |
| `GET /api/codex` | 71.4 kB | 20.8 kB | 3.4× |
| client JS bundle (build) | 411.22 kB | 117.14 kB | 3.5× |
| client CSS bundle (build) | 56.00 kB | 11.11 kB | 5.0× |

`npm run load:gateway` after the changes:

| Cycle | Clients | Characters | Subscriptions peak → after | Redis entries peak → after | Heap before → after |
|---|---|---|---|---|---|
| 1 | 200 → 0 | 200 → 0 | 412 → 12 | 412 → 12 | 14.7 → 38.2 MiB |
| 2 | 200 → 0 | 200 → 0 | 412 → 12 | 412 → 12 | 38.4 → 34.9 MiB |
| 3 | 200 → 0 | 200 → 0 | 412 → 12 | 412 → 12 | 34.9 → 31.3 MiB |

Baseline with no sockets: 12 subscriptions on 12 channels, game online 0. Connect took 1.9–2.4 s
and close 0.1–0.3 s per wave. RSS rose from 103.4 MiB to 167.6 / 212.9 / 274.9 MiB after each cycle
and stayed there: V8 keeps the heap it grew and does not return the pages to the OS, so the heap
band, not RSS equality, is the assertion.

## 3. Verification

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | **169 pass, 0 fail** (54.8 s) |
| `npm run build` | exit 0 (411.22 kB JS / 117.14 kB gzip; 56.00 kB CSS / 11.11 kB gzip) |
| `npm run load:gateway` | PASS, table above |

New evidence in the suites:

- `tests/infra.test.ts` (+2): a whitespace-variant statement groups into one row and slow statements
  are flagged, averaged and sorted; the map stops at 200 statements and reports 60 dropped; static
  files carry an ETag, gzip to the exact source, answer `304` without a body, keep the shell
  `no-cache`, and answer `HEAD` with headers only.
- `tests/api.test.ts` (+2 subtests): `/api/metrics.queries` has totals and a top list after real
  traffic; `/api/bootstrap` returns a validator and a real `304`; `/api/state` is 16.7 kB (under the
  24 kB budget), gzipped on request, plain on `identity`, and still parses to the same character.

## 4. Limitations (stated, not hidden)

1. **Per-process counters.** The profiler lives in the game process. A multi-process deployment
   needs an external aggregator; the gateway has no database queries of its own.
2. **Counters reset on restart.** The snapshot is since boot, not a rolling window.
3. **Top ten only.** The snapshot carries the ten statements with the most total time; a statement
   that is rare and slow appears only through the `slow_query` log.
4. **Truncated SQL keys.** Keys stop at 160 characters; two statements that share a prefix longer
   than that would group together. 200 distinct keys is the memory bound.
5. **gzip, not brotli.** Compression costs one `gzipSync` per API response over 1 kB and one per
   static asset version, cached for assets. A very hot API could trade CPU for bytes differently.
6. **Bootstrap only carries a validator.** `/api/codex` changes with the tuning overlay, so it has
   no content-version ETag and stays uncached; `/api/state` is personal and stays `no-store`.
7. **No query-plan analysis.** The profiler measures wall time inside the synchronous bridge; it
   does not read `EXPLAIN` output, detect N+1 patterns or recommend indexes.
8. **The load test uses a fake Redis.** It exercises real TCP subscribe/unsubscribe semantics, not
   Redis Cluster, Sentinel or persistence. No real Redis server is installed in this environment.

## 5. Files

New: `server/profiling.ts`, `docs/MILESTONE-12-PLAN.md`, `docs/MILESTONE-12-REPORT.md`.

Changed: `server/http.ts` (compression, ETag, `HEAD`, compressed asset cache), `server/db.ts`
(timed facade), `server/config.ts` (`SLOW_QUERY_MS`), `server/routes.ts` (metrics queries, bootstrap
validator), `server/game/state.ts` (single discovery/presence read), `shared/api.ts` (query snapshot
types), `tests/infra.test.ts`, `tests/api.test.ts`, `.env.example`, `README.md`, `docs/04`, `docs/05`,
`docs/06`, `docs/07`.

## 6. Next

M28 — security hardening: external pentest, CSP headers beyond the static shell, and audit-log
anomaly alerts. The measurement tooling from M26 and M27 is the baseline that review starts from.
