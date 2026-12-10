# Milestone 41 — Party-aware raid band (plan)

Status: done. This file records the plan. The result is in
[MILESTONE-27-REPORT.md](MILESTONE-27-REPORT.md).

## 1. Why

M40 brought every solo boss into the band and kept the two four-player raids out of it, because
each one needs a party of four and the probe fought one character at a time. So The Spire Tyrant
(level 22) and The Drowned Choir (level 30) had never been measured, and the sweep printed a
`skipped … raid boss for four players` line for each.

## 2. Target

The same band as M38–M40 — 12–20 rounds, 70% or more wins, last phase in 70% or more fights — but
measured with four players. One raid round is one pass over the party, the same unit the solo band
uses.

## 3. Plan

1. Build the party in the probe through the real services: four characters of the raid's level in
   the best kit they can wear, a party created, joined and marked ready, and the leader opening the
   raid with `startRaid()`.
2. Play the fight through `performAction()` in party order, with the same policy as the solo probe.
   A member at zero health stops acting; the party loses when nobody can act.
3. Measure both raids, change their health to bring them into the band, and keep every solo verdict.
4. Record what the probe does, what it cannot model and the new numbers in a report, the roadmap,
   traceability and the QA script.
