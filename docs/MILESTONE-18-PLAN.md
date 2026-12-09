# Milestone 33 — Player housing (plan)

A character buys one house, decorates it, keeps a chest and can visit other houses. It costs
gold and changes no stat.

## Model

**One house per character.** `houses` is keyed by `char_id` and stores which content type was
bought and what it cost. Prices live in content, so a later price change never rewrites history.

**The type sets the size.** Three types: Lodging Room (1,200 gold, 3 slots, 10 chest stacks),
Townhouse (4,500, 5, 20) and Estate (12,000, 6, 30). Migration `0018` caps the schema at 12 slots
and the service caps at the type.

**Slots are generic.** Any furniture fits any free slot. A player is never stuck with a dead slot
that only one item type can fill, and placement stays one rule: the slot must be free.

**Furniture is owned, then placed.** Buying a piece adds to a per-character count; placing puts
one unit in a slot; removing returns it to the count. A piece stands in one slot at a time, so a
character who owns two lamps can place both. Ten pieces across six categories (light, seat, table,
garden, wall, trophy).

**The chest moves whole instances.** Deposit takes one inventory row (not equipped, not listed)
and keeps its id, item JSON and quantity; withdraw puts the same row back. The limit is a row
count set by the house type.

**Visits are read-only.** `GET /api/house/visit/:name` returns the owner, the type, the placed
pieces and how full the chest is — never what is in it.

## Rules

- A house is bought once. A second purchase is refused and moves no gold.
- Every house action needs a house; without one the answer is `no_house`.
- Placing needs an owned, unplaced piece and a free slot inside the type's count.
- The chest refuses an equipped item, a listed item, a full chest and another character's item.
- No stat, no rent, no upkeep. Ownership and furniture cascade with the character.

## Sub-milestones

| Step | Work | Done when |
|---|---|---|
| M33.1 | Content `server/content/housing.ts`, boot validation, migration `0018` (both engines) | `validateContent()` passes; schema suites expect `0018` |
| M33.2 | Service `server/game/housing.ts` and `tests/housing.test.ts` | Purchase, placement, chest and visitor rules proven |
| M33.3 | Eight routes with validation and rate limits | Live drill on a test-mode server |
| M33.4 | **Housing** panel: buy cards, slots, furniture store, chest, visit box | Panel built and viewed in the browser |
| M33.5 | Docs: report, roadmap, traceability, QA script, infrastructure, README | Gate green |

## Acceptance criteria

- The catalog is valid: unique ids, positive prices, 1–6 slots, 1–30 chest stacks, hex colours.
- A house costs exactly its catalog price and can be bought once.
- Furniture costs its price, is placed in a free slot, and can be removed and replaced.
- The chest returns the same instance, respects the limit and refuses foreign items.
- A visitor sees the decorations and the chest size, never the contents.
- Decorating changes no stat.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test`, `npm run build` pass.

## Out of scope

- Shared or guild houses; a house belongs to one character.
- Furniture crafting, trading or refunds.
- A house name, a guestbook, or a visit counter.
- Multiple rooms or a second floor: a house is one room with numbered slots.
