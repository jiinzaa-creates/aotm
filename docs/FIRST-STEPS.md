# First Steps — the first hour, guided

A new character sees one card on the world view: **First Steps**. It names eight
small deeds, checks the ones already done, and highlights exactly one next step
with a one-line action and a button to the right panel. It is guidance, not a
tutorial: the nav stays open, no panel is locked, and nothing about the game
waits on the card.

## The eight steps

| Step | Read from |
| --- | --- |
| Meet the Oracle | one `character_dialogue_visits` row for `oracle-first-talk` |
| Win a fight | the `first-blood` achievement row |
| Claim a quest | a `quests` row with status `claimed` |
| Reach level 2 | `characters.level` |
| Learn a skill | any `abilities` row |
| Wear something | any `inventory` row with a slot |
| Step into a second world | current world, a discovered location, or a quest giver outside the Crossroads |
| Say hello | guild member, accepted friend, sent letter, or active mentor |

There is no checklist table and no per-step progress. The rows that made the deed
true answer "is it done yet", so an older character who already did the work sees
the step checked the first time the card loads. Derivation lives in
`server/game/firstSteps.ts`; the state payload carries
`firstSteps: { steps, nextId, complete, dismissed }` and the client only renders
it. No client call can mark a step done.

## Dismissal

One tap, permanent for that character, with no question and no shaming copy. The
flag is stored in the existing `meta` key-value store as
`firststeps.dismissed.<charId>`; no migration was needed because the project has
no per-character settings table. Asking the Oracle "what should I do first?"
clears the flag while steps remain, so the card comes back. There is no badge and
no reminder for a dismissed card.

## The Oracle

The Oracle's root conversation has a fourth question, **What should I do
first?**. Its answer is built at request time from the same view the card reads,
so the two can never name different doors. When every step is done the answer
turns to a live system — the bounty slate, the world rotation, or the Ambition
Board — on a daily rotation.

## The title

When the last step lands, the character is granted the title **First Door**, once,
and one audit row `first_steps.completed` is written. The First Door achievement
already pays 50 gold and grants no title, so nothing is paid twice. The checklist
pays no gold, experience, items or stats.

## Panel hints

Six panels show a one-line hint until the system is touched or the hint is
dismissed: Market, Guild, Arena, Housing, Bounties and Factions. The server
decides which hints still apply (`panelHints` in the state payload) from rows the
character already has, and keeps dismissals in `meta` under
`firststeps.hints.<charId>`.

## Audit events

- `first_steps.completed` — once per character, counts and a title only.
- `first_steps.dismissed` — once per dismissal, no detail.
- `first_steps.hint_dismissed` — the panel id only.

## Tests

`tests/firststeps.test.ts` covers the derivation table, all four social
alternatives, dismissal permanence and the Oracle re-show, the title paying once
and nothing else, the complete card, and the sign-in world count.
