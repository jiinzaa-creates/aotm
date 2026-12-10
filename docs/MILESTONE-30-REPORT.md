# Milestone 44 — The band as a CI gate (report)

Status: ✅ shipped. `npm run balance:band` now exits 1 when a boss sits outside its band, and CI runs
it. A full sweep passes in 3.6 seconds, so the gate costs almost nothing.

## 1. What shipped

| Part | Detail |
|---|---|
| Failing exit | `scripts/balance.mjs`: the summary sets `process.exitCode = 1` when any row fails its verdict, and prints `Outside the band: <name> — <reason>` with the numbers: win rate, rounds and last phase for a solo boss or raid, pool share for a shared boss |
| Unmeasured fails too | an encounter the sweep skips prints `Unmeasured: …` and also fails the run, so a boss cannot leave the sweep quietly |
| CI | `.github/workflows/ci.yml` runs `npm run balance:band` after `npm test` and before `npm run build`; the workflow header now lists balance with the other checks |
| Local gate | `npm run verify` is `typecheck && lint && test && balance:band`, so one local command runs what CI runs |
| Docs | this report, `MILESTONE-30-PLAN.md`, roadmap row 44 and its **Planned** line, traceability `R220`–`R221`, QA script step 41, and the two README rows for `verify` and `balance:band` |

No content value changed.

## 2. Verification

| Check | Result |
|---|---|
| `npm run balance:band` | `20/20 bosses inside the band`, exit 0, **3.6 s wall** (3.3 s user) |
| Deliberate failure | The Eternity Sovereign raised from 5,700 to 20,000 health, then `node scripts/balance.mjs --band 2` |
| The failure output | `Outside the band: The Eternity Sovereign — long, too hard, last phase rare (0% wins, 35 rounds, last phase 0%)`, then `Balance failed the gate. Fix the content, or change the band and record why.`, **exit 1** |
| Restore | `git checkout server/content/enemies.ts`; the value is 5,700 again and the file is clean |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | 256 pass, 0 fail |

## 3. Things worth knowing

- The gate reads the same verdicts the report prints, so there is no second rule to keep in step. The
  band itself is unchanged: 12–20 rounds, 70%+ wins, last phase in 70%+ fights for a solo boss or a
  raid; 8–14% of the pool per prepared character for a shared boss.
- The run is cheap because the probe fights in process against a temporary database: about 520 fights
  for 26 encounters take under four seconds. The full sweep fits in CI without a timeout change.
- A small fight count is noisy. The failure test used `--band 2`, and that run also flagged The
  Rootmother at 21 rounds and The Unnameable at 50% last phase, both dice. CI uses the 20-fight
  default, which is what the band numbers in the reports were measured with.
- One boss outside the band now blocks a merge, so a content change that weakens or hardens a boss
  must update health in the same commit — which is the intent.

## 4. Next

- A party-aware probe with roles (a healer and a tank) would measure the shared bosses the way a real
  group meets them.
- The public deploy still needs a host, a domain, TLS and the provider secrets.
