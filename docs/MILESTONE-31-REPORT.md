# Milestone 45 — A reproducible band (report)

Status: ✅ shipped. The probe seeds its dice. Two sweeps at the same seed and count print byte-identical
output, so the CI gate cannot flake on its own rolls.

## 1. What shipped

| Part | Detail |
|---|---|
| Seeded dice | `scripts/balance.mjs`: a Mulberry32 generator replaces `Math.random` before any engine module loads. Every roll in the game reads it: `core.ts` (`rollInt`, `rollFloat`, `chance`, `pick`, `weighted`), the loot and affix rolls, and character creation |
| Seed flag | `--seed <n>`, default **1**. `npm run balance:band -- --seed 7` runs another sequence; the sweep prints `seed 1 · 20 fights per encounter · …` as its first line |
| Quiet engine log | the probe sets `LOG_LEVEL=warn`, so the migration line with its timestamp no longer splits two runs that are otherwise the same |
| CI | the balance step now runs the sweep twice, keeps the first output, and `diff`s the second against it. `set -o pipefail` keeps a failing band from being hidden by the pipe |
| Docs | this report, `MILESTONE-31-PLAN.md`, roadmap row 45, traceability `R222`–`R223`, QA script step 42, README row for `balance:band` |

No game code changed. The seed lives in the probe process only, so the live server still rolls real
dice.

## 2. Verification

| Check | Result |
|---|---|
| Two sweeps, default seed, 20 fights each | `diff` of the full output is empty — **byte-identical**, including every round count, share and verdict |
| First line | `seed 1 · 20 fights per encounter · one prepared character per boss unless noted` |
| Summary, both runs | `20/20 bosses inside the band`, exit 0 |
| Other seeds (7, 13, 42, 99) | every one reads `20/20 bosses inside the band`, and the numbers move |
| Example of the spread | Moonfall Oni: seed 1 gives 17 rounds and a 95% last phase, seed 7 gives 17 rounds and 90% |
| `npm run balance:band -- --seed 7` | the flag reaches the script through the npm script |
| `npm run typecheck` | exit 0 |
| `npm run lint` | exit 0 |
| `npx prettier --check .` | clean |
| `npm test` | 256 pass, 0 fail |

## 3. Things worth knowing

- A fixed seed hides run-to-run spread by design. That is the trade: CI is stable, and the spread is
  still visible by running another seed. The reports record the numbers at seed 1, so a later sweep
  can be compared against them.
- A boss that only passes on a lucky roll can now sit at the edge for a long time without failing,
  because the gate always rolls the same dice. The guard against that is the seed sweep above: a
  content change can be checked at several seeds. All five seeds tested read 20/20.
- The generator is deterministic across platforms because it uses only integer multiplication,
  shifts and IEEE doubles; no platform random source is involved.
- `LOG_LEVEL=warn` only touches the probe's own output. A warning or error from the engine still shows
  and still earns a look.

## 4. Next

- Optionally make the band check two seeds (for example 1 and 7) so a verdict must hold twice.
- A party-aware probe with roles (a healer and a tank) would measure the shared bosses the way a real
  group meets them.
- The public deploy still needs a host, a domain, TLS and the provider secrets.
