# Milestone 31 — Cosmetics store (plan)

Post-launch milestone. The roadmap names it "cosmetics store (M31)"; this plan fixes what
that means in code, and what it deliberately does not mean.

## Goal

A player can buy appearance items with gold and wear them, and nothing about combat,
progression or the economy changes because of it.

## Scope

1. **Catalog.** A validated content pack (`server/content/cosmetics.ts`) with four slots —
   outfit, mount, aura, frame — and a gold price per item. Boot validation rejects a
   duplicate id, an unknown slot, a non-positive price, a non-hex colour and a slot with no
   items.
2. **Ownership.** Account-wide. Buying once unlocks the item for every character on the
   account. The purchase row keeps the price actually paid, so a later price change does not
   rewrite history.
3. **Equipping.** Per character, one cosmetic per slot. Equipping a second outfit replaces
   the first; unequipping clears the slot.
4. **Server authority.** The price comes from the catalog, never from the request. Gold is
   spent inside the same transaction that records the purchase. An equip is refused unless
   the account owns the item. Every purchase, equip and unequip writes an audit row.
5. **API.** `GET /api/cosmetics`, `POST /api/cosmetics/buy`, `POST /api/cosmetics/equip`,
   `POST /api/cosmetics/unequip`. Buy and equip are rate limited per character.
6. **Client.** A Cosmetics panel with the gold balance, the four worn slots and the catalog
   grouped by slot. The Character panel gains a "Look" strip that shows what is worn.
7. **State.** `GameState.cosmetics.equipped` carries the worn items so the character card
   renders without a second request.
8. **Schema.** `migrations/0015_cosmetics.sql` and its Postgres twin: `cosmetic_owned`
   (account, item, price paid) and `cosmetic_equipped` (character, slot, item).

## Decisions

- **Gold, not real money.** No payment provider is configured, and the milestone is a store,
  not a checkout. The schema records `price_paid` so a future purchase ledger can reuse it.
  The roadmap's monetization note stays true: no stat items, no loot boxes, no XP boosts.
- **Account-wide ownership, per-character look.** A player who buys an outfit expects every
  character to be able to wear it; a player who runs two characters expects them to look
  different.
- **No stat column anywhere.** A cosmetic that changed a number would be pay-to-win. The
  test suite proves derived stats are identical before and after equipping a full set.
- **Catalog in code, not in the database.** Same rule as every other content pack: a balance
  change is one reviewed diff, and the boot validator refuses broken data.

## Acceptance criteria

- The catalog passes `validateContent()` and every slot has at least one item.
- A purchase deducts exactly the catalog price, records ownership and writes an audit row.
- A second purchase of the same item is refused and gold is unchanged.
- A purchase without enough gold is refused and nothing is recorded.
- An unknown cosmetic id is refused on buy and on equip.
- Equipping an unowned cosmetic is refused.
- Equipping a second cosmetic in the same slot replaces the first.
- Unequipping clears the slot; unequipping an empty slot is refused.
- A second character on the same account owns the item but does not wear it.
- Derived stats are identical before and after equipping a full set.
- `npm run typecheck`, `npm run lint`, `npx prettier --check .`, `npm test` and
  `npm run build` pass.

## Out of scope

- Real-money purchase, a payment provider, receipts and refunds.
- The seasonal cosmetic pass (M32), trading cosmetics between players, and cosmetic drops.
- Entity CRUD for the catalog from the admin studio; the catalog is a code-reviewed content
  change, like items and abilities.
