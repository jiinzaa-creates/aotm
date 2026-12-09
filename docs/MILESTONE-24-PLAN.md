# Milestone 38 — Boss balance pass (plan)

M36 finished the release path and M37 added the next release world. The first check of a new boss
against a character of its own level then showed a gap the roadmap never carried: five of the six
bosses a tier-2 character can meet sit outside any reasonable fight length or win rate. M37 also
left a balance claim in M35's record that a real probe does not reproduce.

This milestone measures every tier-2 boss the same way and moves the ones outside the band.

## Model

**Fight the engine, do not model it.** `scripts/balance.mjs` creates a throwaway character in a
temporary database, gives it gear for its level and five healing draughts, starts the real boss
encounter and plays turns through `performAction()`. Nothing is re-implemented: damage, telegraphs,
phases, enrage, guarding and potions all come from the game.

**One character per boss, at the boss's level.** Attributes follow the level-up curve (about three
points a level, mostly strength and vitality), the kit is the best tier that level unlocks (tier 2
below level 11, tier 3 above), rolled rare, and the policy is plain: a draught under 35% health, a
heavy attack when stamina allows, a basic strike otherwise. Abilities are never cast, so a player
with a full rotation wins more easily than the probe shows.

**The band.** A boss is inside it when a prepared character of its level sees:

- 12–20 rounds to kill;
- at least 70% wins;
- the last phase in at least 70% of fights.

**Scope: the six bosses a tier-2 character meets** — levels 7 to 17. The later bosses (level 18 and
above) are fought with gear tiers the probe does not model yet, so they are out of scope and listed
as a limitation rather than tuned blind.

## Rules

- Health is the knob. Attack, defense, abilities, phases, enrage and loot stay as authored unless a
  fight is decided in the first three rounds, which no tier-2 boss is.
- Rewards (experience and gold) do not change; a shorter fight still pays the same.
- A boss already inside the band is left alone (The Rootmother).
- The old claim is corrected, not deleted: the record says what was measured, when, and with what.
- The probe is a tool, not a test: it prints the numbers and a verdict, and the run is recorded in
  the report.
