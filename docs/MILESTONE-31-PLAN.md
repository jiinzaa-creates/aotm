# Milestone 45 — A reproducible band (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-31-REPORT.md](MILESTONE-31-REPORT.md).

## 1. Why

Every attempt in the probe rolled fresh dice, so the same content could pass one sweep and fail the
next. M44 put the sweep in CI as a gate, which makes that fatal: a red build would send a person
looking for a content change that is not there. The tightest lines are close to an edge (The Ninefold
Echo sat at 8% of the pool, which is the floor; Moonfall Oni's last phase has read 90% and 95% on
different runs).

## 2. Target

- The same seed and the same fight count replay the same output: same numbers, same verdicts.
- A different seed still shows the spread, so a boss that only passes on a lucky run can be found.
- CI proves it: it runs the sweep twice and compares the two outputs before it trusts the verdict.

## 3. Plan

1. Replace `Math.random` in the probe process with a small seeded generator, before any engine module
   loads. Every roll in the game goes through `Math.random` (`core.ts` `rollInt`, `rollFloat`,
   `chance`, `pick`, `weighted`, plus loot, item affixes and character creation), so one replacement
   covers the whole fight.
2. Add `--seed <n>`, default 1, and print the seed at the top of a sweep.
3. Silence the engine's info log in the probe, because each line carries a timestamp and two runs
   would then differ by that line alone.
4. Run the sweep twice at the default seed and compare the output byte for byte; run other seeds to
   confirm the numbers move when the seed changes.
5. Make the CI step run the sweep twice and `diff` the outputs.
