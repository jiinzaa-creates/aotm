/**
 * Value receipts: every gold, experience and item movement leaves a durable,
 * attributable row in the same transaction as the change.
 *
 * These tests drive the real modules against the throwaway database. They prove
 * a quest turn-in records all three values, a refused action leaves no receipt,
 * a market sale labels its 5% tax and reconciles both balances, a direct trade
 * records both sides once, and mail attachments record send and claim.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { addItem, loadCharacterOrThrow } from '../server/game/character.ts';
import { generateItem } from '../server/game/loot.ts';
import { claimQuest } from '../server/game/quests.ts';
import { QUEST_BY_ID } from '../server/content/quests.ts';
import { buyFromMerchant } from '../server/game/shop.ts';
import { buyFromMarket, listOnMarket, marketListings } from '../server/game/inventory.ts';
import {
  acceptTrade,
  confirmTrade,
  inviteTrade,
  lockTrade,
  setTradeOffer,
  tradeViewFor,
} from '../server/game/trade.ts';
import { sendMail, claimMail } from '../server/game/mail.ts';
import { applyPresenceUpdate } from '../server/hub.ts';

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(gold = 1000, level = 10): { id: string; name: string } {
  seq += 1;
  const userId = `u-receipt-${RUN}-${seq}`;
  const charId = `c-receipt-${RUN}-${seq}`;
  const name = `Receipt ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, level, xp, gold,
        attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', ?, 0, ?, '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    level,
    gold,
    NOW,
    NOW,
  );
  return { id: charId, name };
}

function rowsFor(charId: string): {
  kind: string;
  currency: string;
  amount: number;
  balance_after: number;
  item_template_id: string | null;
  ref_type: string;
  ref_id: string | null;
  counterparty_char_id: string | null;
}[] {
  return all('SELECT * FROM player_transactions WHERE char_id = ? ORDER BY at, id', charId);
}

function markQuestComplete(charId: string, questId: string): void {
  const def = QUEST_BY_ID.get(questId);
  const progress = Object.fromEntries((def?.objectives ?? []).map((objective) => [objective.id, objective.count]));
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at, journey, claimed_journey)
     VALUES (?, ?, ?, 'complete', ?, ?, NULL, 0, NULL)`,
    `${charId}:${questId}`,
    charId,
    questId,
    JSON.stringify(progress),
    NOW,
  );
}

test('a quest turn-in records experience, gold and item together, and a refused one writes none', () => {
  const hero = seed(0, 10);
  markQuestComplete(hero.id, 'first-door-notes');
  const paid = claimQuest(loadCharacterOrThrow(hero.id), 'first-door-notes');
  const after = loadCharacterOrThrow(hero.id);
  const rows = rowsFor(hero.id).filter((row) => row.ref_type === 'quest' && row.ref_id === 'first-door-notes');

  assert.equal(paid.gold, 50);
  assert.equal(paid.items.length, 1);
  assert.equal(rows.length, 3, 'gold, experience and the potion each wrote one row');
  const gold = rows.find((row) => row.currency === 'gold')!;
  assert.deepEqual(
    { kind: gold.kind, amount: gold.amount, balance_after: gold.balance_after },
    { kind: 'quest', amount: 50, balance_after: 50 },
  );
  const xp = rows.find((row) => row.currency === 'xp')!;
  assert.equal(xp.kind, 'quest');
  assert.equal(xp.amount, paid.xp);
  assert.equal(xp.balance_after, after.xp);
  const item = rows.find((row) => row.currency === 'item')!;
  assert.equal(item.kind, 'quest');
  assert.equal(item.item_template_id, 'minor-potion');
  assert.equal(item.amount, 1);
  assert.equal(item.balance_after, 1);

  // A second turn-in is refused after the write, so no new row appears.
  assert.throws(() => claimQuest(loadCharacterOrThrow(hero.id), 'first-door-notes'));
  assert.equal(
    rowsFor(hero.id).filter((row) => row.ref_type === 'quest').length,
    3,
    'the refused repeat wrote nothing',
  );

  // The full-bag rollback: the gold and experience are written before addItem
  // throws, and the transaction must take them all back together.
  const full = seed(0, 10);
  for (let index = 0; index < 60; index += 1) {
    addItem(full.id, generateItem('scrap-sword', 'common'), 1);
  }
  markQuestComplete(full.id, 'first-door-notes');
  assert.throws(() => claimQuest(loadCharacterOrThrow(full.id), 'first-door-notes'));
  const fullAfter = loadCharacterOrThrow(full.id);
  assert.equal(fullAfter.gold, 0, 'the refused turn-in took the gold back');
  assert.equal(fullAfter.xp, 0, 'the refused turn-in took the experience back');
  assert.equal(
    rowsFor(full.id).length,
    0,
    'nothing was written to the ledger for a rolled-back turn-in',
  );
});

test('a market sale labels the 5% tax and reconciles both balances', () => {
  const seller = seed(100);
  const buyer = seed(500);
  const item = generateItem('scrap-sword', 'common');
  addItem(seller.id, item, 1);
  listOnMarket(seller.id, item.id, 100);
  const listing = marketListings(buyer.id).find((entry) => entry.sellerName === seller.name)!;
  assert.ok(listing);

  buyFromMarket(buyer.id, listing.id);

  const sellerGold = rowsFor(seller.id).filter((row) => row.currency === 'gold');
  const sale = sellerGold.find((row) => row.ref_type === 'market_sale')!;
  const tax = sellerGold.find((row) => row.ref_type === 'market_tax')!;
  assert.equal(sale.amount, 100);
  assert.equal(sale.balance_after, 200);
  assert.equal(sale.counterparty_char_id, buyer.id);
  assert.equal(tax.amount, -5, 'the tax is its own labeled line, not folded into the net');
  assert.equal(tax.balance_after, 195);
  assert.equal(tax.counterparty_char_id, buyer.id);
  assert.equal(
    loadCharacterOrThrow(seller.id).gold,
    sale.amount + tax.amount + 100,
    'the visible sale and tax reconcile to the stored balance',
  );

  const buyerGold = rowsFor(buyer.id).filter((row) => row.currency === 'gold');
  assert.equal(buyerGold.length, 1);
  assert.equal(buyerGold[0]!.ref_type, 'market_buy');
  assert.equal(buyerGold[0]!.amount, -100);
  assert.equal(buyerGold[0]!.balance_after, 400);
  assert.equal(buyerGold[0]!.counterparty_char_id, seller.id);

  const buyerItem = rowsFor(buyer.id).find((row) => row.ref_type === 'market_buy_item')!;
  const sellerItem = rowsFor(seller.id).find((row) => row.ref_type === 'market_sell_item')!;
  assert.equal(buyerItem.item_template_id, 'scrap-sword');
  assert.equal(buyerItem.amount, 1);
  assert.equal(buyerItem.balance_after, 1);
  assert.equal(sellerItem.item_template_id, 'scrap-sword');
  assert.equal(sellerItem.amount, 1);
  assert.equal(sellerItem.balance_after, 0);
});

test('a direct trade records both sides once and a retry adds nothing', () => {
  const a = seed(1000);
  const b = seed(500);
  for (const fixture of [a, b]) {
    applyPresenceUpdate({
      charId: fixture.id,
      online: true,
      name: fixture.name,
      level: 10,
      power: 10,
      worldId: 'crossroads',
      locationId: 'nexus-plaza',
    });
  }
  const itemA = `i-receipt-trade-${RUN}-${++seq}`;
  const itemB = `i-receipt-trade-${RUN}-${++seq}`;
  const jsonA = generateItem('scrap-sword', 'rare');
  const jsonB = generateItem('scrap-sword', 'rare');
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    itemA,
    a.id,
    JSON.stringify(jsonA),
    'scrap-sword',
    3,
    NOW,
  );
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    itemB,
    b.id,
    JSON.stringify(jsonB),
    'scrap-sword',
    1,
    NOW,
  );

  inviteTrade(loadCharacterOrThrow(a.id), b.name);
  acceptTrade(loadCharacterOrThrow(b.id));
  setTradeOffer(loadCharacterOrThrow(a.id), 200, [itemA]);
  setTradeOffer(loadCharacterOrThrow(b.id), 50, [itemB]);
  lockTrade(loadCharacterOrThrow(a.id));
  lockTrade(loadCharacterOrThrow(b.id));
  const version = tradeViewFor(loadCharacterOrThrow(a.id))!.version;
  assert.equal(confirmTrade(loadCharacterOrThrow(a.id), version).settlement, null);
  assert.ok(confirmTrade(loadCharacterOrThrow(b.id), version).settlement);

  const aRows = rowsFor(a.id);
  const bRows = rowsFor(b.id);
  assert.equal(aRows.filter((row) => row.ref_type === 'trade').length, 2);
  assert.equal(bRows.filter((row) => row.ref_type === 'trade').length, 2);
  assert.deepEqual(
    aRows
      .filter((row) => row.currency === 'gold' && row.ref_type === 'trade')
      .map((row) => row.amount)
      .sort((x, y) => x - y),
    [-200, 50],
  );
  assert.equal(
    aRows.find((row) => row.ref_type === 'trade_give')?.amount,
    3,
    'the stack of three left the giver on the ledger',
  );
  assert.equal(
    aRows.find((row) => row.ref_type === 'trade_receive')?.amount,
    1,
    'the one item received is on the ledger too',
  );
  assert.equal(
    aRows.find((row) => row.ref_type === 'trade_give')?.item_template_id,
    'scrap-sword',
  );
  assert.equal(aRows.filter((row) => row.ref_type === 'trade').find((row) => row.amount === 50)?.balance_after, 850);

  assert.throws(() => confirmTrade(loadCharacterOrThrow(a.id), version));
  assert.equal(rowsFor(a.id).length, aRows.length, 'a retry cannot double-record a settlement');
  assert.equal(rowsFor(b.id).length, bRows.length, 'a retry cannot double-record the other side');
});

test('mail item attachments record send and claim, and a refused claim adds nothing', () => {
  const alice = seed(500);
  const brin = seed(0);
  addItem(alice.id, generateItem('aether-dust', 'common'), 3);
  const dustId = one<{ id: string }>(
    "SELECT id FROM inventory WHERE char_id = ? AND template_id = 'aether-dust'",
    alice.id,
  )!.id;

  const sent = sendMail(loadCharacterOrThrow(alice.id), {
    toName: brin.name,
    subject: 'Dust for the road',
    body: '',
    gold: 120,
    items: [{ inventoryId: dustId, qty: 2 }],
  });
  const sentItem = rowsFor(alice.id).find(
    (row) => row.ref_type === 'mail_sent_item' && row.ref_id === sent.mailId,
  )!;
  assert.equal(sentItem.item_template_id, 'aether-dust');
  assert.equal(sentItem.amount, 2);
  assert.equal(sentItem.balance_after, 1);
  assert.equal(sentItem.counterparty_char_id, brin.id);

  claimMail(loadCharacterOrThrow(brin.id), sent.mailId);
  const claimedItem = rowsFor(brin.id).find(
    (row) => row.ref_type === 'mail_claimed_item' && row.ref_id === sent.mailId,
  )!;
  assert.equal(claimedItem.item_template_id, 'aether-dust');
  assert.equal(claimedItem.amount, 2);
  assert.equal(claimedItem.balance_after, 2);
  assert.equal(claimedItem.counterparty_char_id, alice.id);

  const before = rowsFor(brin.id).length;
  assert.throws(() => claimMail(loadCharacterOrThrow(brin.id), sent.mailId));
  assert.equal(rowsFor(brin.id).length, before, 'a refused repeat claim writes nothing');
});

test('a full-bag merchant purchase rolls back the gold and its receipt', () => {
  const buyer = seed(1000, 10);
  for (let index = 0; index < 60; index += 1) {
    addItem(buyer.id, generateItem('scrap-sword', 'common'), 1);
  }
  assert.throws(() => buyFromMerchant(buyer.id, 'broker-juno', 'minor-potion', 1));
  assert.equal(loadCharacterOrThrow(buyer.id).gold, 1000, 'no gold left the buyer');
  assert.equal(rowsFor(buyer.id).length, 0, 'no purchase receipt survived the rollback');
});
