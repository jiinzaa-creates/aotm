# Milestone 44 — The band as a CI gate (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-30-REPORT.md](MILESTONE-30-REPORT.md).

## 1. Why

`npm run balance:band` printed `Outside: …` when a boss left the band, then exited 0. A report that
always passes is not a check. A content change that moves a boss out of the band could reach `main`
with a green build. CI also did not run the band at all.

## 2. Target

- A boss outside the band makes `npm run balance:band` exit 1, and the output names the boss and the
  reason.
- An encounter the sweep cannot measure also fails, so a boss cannot drop out of the sweep quietly.
- The GitHub workflow runs the band, and `npm run verify` runs it too, so the local gate and CI are
  the same set of checks.

## 3. Plan

1. Set `process.exitCode = 1` in the band summary when any row fails its verdict, and print one line
   per failing boss with the numbers that failed.
2. Fail when the sweep skips an encounter.
3. Add `npm run balance:band` to `.github/workflows/ci.yml` after `npm test`, and to the `verify`
   script.
4. Prove both paths: a full sweep must exit 0, and a deliberately wrong health value must exit 1.
5. Record the result, including the run time, because the gate now costs CI minutes.
