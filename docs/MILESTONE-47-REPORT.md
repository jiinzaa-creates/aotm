# Milestone 47 — Two seeds in the gate (report)

Status: ✅ shipped. The CI band step now fails when an encounter is outside the band at seed 1 **or**
seed 7, and it still fails when two runs of the same seed differ. The two-seed check also runs in
`npm run verify`.

## 1. What shipped

| Part | Detail |
|---|---|
| CI | `.github/workflows/ci.yml`: under `set -o pipefail`, run `npm run balance:band` and keep the log, run it again and `diff` the second against the first, then run `npm run balance:band -- --seed 7`. A failing band at either seed stops the job, and a pipe cannot hide the exit code |
| Local | new `npm run balance:seeds` runs seed 1 and then seed 7; `npm run verify` ends with it, so the local gate checks what CI checks |
| Quiet report | `scripts/balance.mjs` sets `LOG_LEVEL=error` instead of `warn` |
| Docs | this report, `MILESTONE-47-PLAN.md`, roadmap row 47, traceability `R226`–`R227`, QA script step 44, README rows for `verify`, `balance:band` and the new `balance:seeds` |

No content value changed. No game code changed.

## 2. Why the log level moved

The first attempt at the CI block failed its `diff`. The extra line was a slow-query warning:

```
{"service":"aotm","ms":344.96,"thresholdMs":100,"sql":"INSERT INTO inventory …","count":50,"level":"warn", … }
```

That line carries a duration and a timestamp, so it appears only when the machine is busy. It has
nothing to do with balance, but it split two sweeps that were otherwise the same. The probe now asks
for errors only; a real error still prints.

## 3. Verification

| Check | Result |
|---|---|
| Three seed-1 sweeps in a row | `diff` empty between run 1, 2 and 3 — byte-identical |
| Seed 1 summary | `20/20 bosses inside the band`, 20 lines ending in `ok`, exit 0 |
| Seed 7 | `20/20 bosses inside the band`, exit 0, 20 lines ending in `ok` |
| `npm run balance:seeds` | exit 0, prints `20/20 bosses inside the band` twice |
| CI block, run locally | same commands and order as the workflow: seed 1 twice, `diff`, then seed 7 — all pass |
| `npm run typecheck` / `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | 256 pass, 0 fail |

## 4. Things worth knowing

- Two seeds do not prove every roll. An encounter that sits exactly on an edge for both seeds can
  still pass; with M46's margins no encounter is near an edge at either seed, and the seed-7 run is
  the cheapest way to catch a change that leans on one lucky sample.
- The reproducibility check still uses seed 1 twice, so CI proves repeatability separately from
  breadth.
- The two seeds cost about eight seconds of CI time in total.
- A run that fails at seed 7 but passes at seed 1 tells the reader that the change is near an edge,
  not that it is wrong. The gate treats both as a failure on purpose: an edge in CI becomes a flake
  later.

## 5. Next

- Consider a third seed (13) only if a change ever passes at 1 and 7 but looks tight in the report.
- A party-aware probe with roles (a healer and a tank) would measure the raids the way a real group
  meets them.
- The public deploy still needs a host, a domain, TLS and the provider secrets.
