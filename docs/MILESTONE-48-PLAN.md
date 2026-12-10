# Milestone 48 — A second raid profile (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-48-REPORT.md](MILESTONE-48-REPORT.md).

## 1. Why

The sweep measures each raid with four characters at the raid's level, in rare kit, with five
draughts each. That answers one question: does a prepared party win inside the band? It does not say
how much the raid asks of that party. A raid that barely survives and a raid that wins with half the
group at full health print the same `ok`.

## 2. Target

- A second line per raid: the same level and party size, **common kit and no draughts**.
- The line reports wins, rounds, the last phase reached and the lowest member health, so a reader can
  see where the party stops.
- The line is not a band verdict. It fails the sweep only in the reverse direction: if a party with
  no preparation clears a raid, the raid has lost its bite.

## 3. Plan

1. Run a second profile per raid in `bandBosses()` with `makeRaidGroup(raid, boss, level, 'common', 0)`
   and print it with the same line format, marked `common kit, no draughts`.
2. Give the line its own verdict: `stops here` below 70% wins, `clears without preparation` at 70% or
   above. The second one fails the sweep and names the raid.
3. Keep the band summary unchanged: only the prepared rows are band rows, so the line still reads
   `20/20 bosses inside the band`.
4. Check the sweep at seed 1 (three times) and seed 7, and record what each raid does without
   preparation.
