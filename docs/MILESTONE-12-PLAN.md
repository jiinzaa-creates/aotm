# Milestone 12 Plan — Performance Pass (M27)

**Roadmap:** M27 · **Theme:** make the hot read path measurable and cheaper without changing a
single game rule or response field the client renders.

**Status:** ✅ implemented. See `docs/MILESTONE-12-REPORT.md` for evidence and limitations.

## Goal

Four measured improvements, each with a test where it can have one:

1. **Query profiling** — every statement through `server/db.ts` is timed and grouped, the top
   statements and slow-query counts appear in `GET /api/metrics`, and a statement over
   `SLOW_QUERY_MS` logs one `slow_query` line per statement per five seconds.
2. **Payload trimming** — JSON and text responses are gzipped above 1 kB when the client accepts
   it, and `/api/state` has a payload budget test so a large field cannot creep back in unnoticed.
3. **Cache headers** — static assets carry a weak ETag and answer `304`, immutable hashed assets
   keep the one-year immutable cache, `/api/bootstrap` gets a content-version ETag with a short
   public cache, and the HTML shell stays `no-cache`.
4. **Load test** — the 200-socket gateway run from M26 stays the measured path and must pass after
   the changes.

Acceptance targets:

1. `/api/metrics.queries` reports totals, average, maximum, slow count and the top ten statements.
2. The profiler is bounded (200 distinct statements) and does not grow without limit.
3. A slow statement is logged with its duration and normalised SQL, at most once per five seconds.
4. `/api/state` stays under 24 kB uncompressed, and both API JSON and text assets use gzip.
5. Static files and `/api/bootstrap` answer `304` to a matching `If-None-Match`.
6. `npm run load:gateway` passes: 200 sockets, three cycles, counters and Redis subscriptions back
   to baseline, heap inside its band.
7. `typecheck`, `lint`, `format:check`, `npm test` and `build` pass.

## Design

### Query profiler (`server/profiling.ts`)

- `recordQuery(sql, ms)` is called from `all`, `one`, `run`, `readAll` and `readOne`, so it covers
  SQLite and the synchronous Postgres worker without touching either backend.
- Statements are grouped by a whitespace-normalised key, truncated to 160 characters. Parameter
  values never enter the key because every query is parameterised.
- The map is capped at 200 distinct statements; the overflow counter (`truncated`) records what was
  dropped, while global totals keep counting every query.
- `configureProfiling(SLOW_QUERY_MS)` sets the threshold (default 100 ms, 1–60000). Slow queries
  are counted, summed and logged through the existing redacting JSON logger.

### Payloads (`server/http.ts`)

- API JSON over 1 kB is gzipped per response when `Accept-Encoding` allows it; `Vary:
  Accept-Encoding` is always sent so a shared cache cannot mix the two forms.
- Static text, JS, CSS, JSON and SVG over 1 kB are gzipped and the compressed body is cached by
  path plus validator (64 entries), so a rebuild changes the key instead of serving stale bytes.
- `HEAD` returns headers only.

### Caching

- Static assets: `W/"<size>-<mtime>"` ETag; hashed `assets/*` keep `public, max-age=31536000,
  immutable`; `index.html` stays `no-cache` and revalidates.
- `/api/bootstrap`: `Cache-Control: public, max-age=300` with `ETag: "bootstrap-<content version>"`.
- Everything else keeps `no-store`; personal state must never be cached.

### State payload

`buildState` read discoveries once and presence once, and reuses both for `location`, `nearby` and
`onlineCount`. The response shape is unchanged.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `SLOW_QUERY_MS` | `100` | A statement at or above this duration is counted and logged as slow |

## Testing

- `tests/infra.test.ts`: profiler grouping, average/max, slow counts, bound and overflow; static
  ETag, gzip, `304`, `no-cache` shell and `HEAD`.
- `tests/api.test.ts`: `/api/metrics.queries` after real traffic; bootstrap ETag with a real `304`;
  `/api/state` under budget with gzip on request and identity without.
- `npm run load:gateway`: unchanged 200-socket gate.

## Out of scope (stated, not hidden)

- Query-plan analysis, index recommendations and automatic N+1 detection.
- Caching personal state or `/api/codex`; a 304 for codex would need a revision key that follows the
  tuning overlay.
- Brotli (gzip is available in Node core; brotli needs a quality choice and a CPU budget decision).
- Browser performance (image sizes, render timing) and a CDN. M28 hardening and M30 release work
  own those.
