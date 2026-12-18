# Direct trade — hand to hand

Batch 56. Three tables, migration **0044**. A two-sided swap of gold and whole bag rows.
Nothing is created, nothing is taxed, and nothing moves until both people lock the offer and
then confirm the same version.

## Tables

```
trades(id, inviter_char_id, invitee_char_id, status, version, inviter_gold, invitee_gold,
       inviter_locked, invitee_locked, inviter_confirmed, invitee_confirmed,
       created_at, updated_at, expires_at, settled_at)
trade_items(trade_id, side, inventory_id, item_json)
trade_members(char_id PRIMARY KEY, trade_id, side, joined_at)
```

`trade_members` is the one-open-trade guard in the database: the primary key on `char_id`
makes a second trade impossible even if two invitations race. A trade that settles, is
declined, cancelled or expires deletes both member rows but keeps the `trades` history.

`trade_items.item_json` is a display copy of the offered row. Settlement ignores it and reads
the live `inventory` row, so an item changed or moved after locking fails the swap instead of
being replaced.

## The flow

1. **Invite** by exact name. The target must be online, not in a fight, not in another trade,
   not blocked with the inviter, and not on the same account. Every one of those refusals is
   `trade_unavailable` with the same sentence.
2. **Accept** opens the trade. **Decline** is silent: no notice, mail or chat line.
3. **Offer** gold and up to eight rows from the bag. A row must be unequipped, unlisted and
   not a season reward. Any change bumps `version` and clears both locks and both confirmations.
4. **Lock** validates the gold against the live balance. Both locks set the trade to `locked`.
5. **Confirm** names the version the player saw. A stale version is refused with
   `stale_offer` before anything is touched. The second confirmation settles.
6. **Settlement** is one transaction: re-read every gold balance and inventory row, move the
   rows by `char_id` only (the item JSON is byte-for-byte unchanged), exchange gold by direct
   `UPDATE`, write `trade.settle` for each side, delete the member rows. Any failure rolls the
   whole thing back and clears both confirmations, so the session is exactly pre-confirm.

## Expiry

Five minutes without an action expires an invitation or an open offer with nothing moved. A
logout shortens the remaining time to a 60-second grace instead of cancelling at once. The
sweeper runs every 60 seconds; every trade read also expires due rows first.

## Counters

Trade volume never counts. Settlement writes one `player_transactions` transfer receipt per
side for the gold and items that moved (with the other character as counterparty), but it
does not touch guild treasury or expedition points, does not count a bounty, a market sale,
a goal or an achievement, and does not call `grantGold`. It moves existing rows and existing
gold only.

## Loadouts

A loadout stores item ids, not items (Batch 37). If a traded row is named by the old owner's
loadout, applying that loadout skips the slot with `Missing from your bag.` and leaves the
worn item alone. Verified in `tests/trade.test.ts`.

## Blocking, reporting, receipts

A block cancels an open trade between the two at once. The trade window can file the existing
player report (reason `other`, note "Reported from the direct trade window"); no new report
logic exists. Both sides get one `trade_settled` notice with the gold and row counts, keyed by
trade and character so a retry cannot double it. An invitation writes no notice and no mail.

## Tests

`tests/trade.test.ts` covers invite, accept, decline, one open trade, the identical refusal,
same-account refusal, expiry and logout grace, offer changes unlocking both sides, stale
confirmations, gold over balance at lock and settlement, an item made ineligible mid-trade,
a happy swap with exact JSON and audit/notice rows, pass-only/equipped/listed rows, bag
exposure, and the loadout skip.
