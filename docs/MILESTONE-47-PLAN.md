# Milestone 47 — Two seeds in the gate (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-47-REPORT.md](MILESTONE-47-REPORT.md).

## 1. Why

M45 made the sweep repeatable, so CI compares two runs of one seed and trusts the verdict. One seed
is one sample: a content change can move an encounter onto an edge that happens to fall the safe way
for that seed, and the build stays green. M46 gave the two tightest encounters room, and the next step
is to make the gate look at more than one roll.

## 2. Target

- CI fails when an encounter is outside the band at **either** seed 1 or seed 7.
- CI still fails when two runs of the same seed differ, so the reproducibility check stays.
- A local `npm run verify` checks the same two seeds, so the local gate and CI stay one set.

## 3. Plan

1. CI: run seed 1 twice and `diff` the logs, then run seed 7 under the same `set -o pipefail`.
2. Add `npm run balance:seeds` (seed 1 then seed 7) and use it in `npm run verify`.
3. Remove the slow-query warning from the report, because it carries a duration that depends on the
   machine and would break the `diff` for a reason that has nothing to do with balance.
4. Run the CI block and the new script locally, three times over, and record what each run printed.
