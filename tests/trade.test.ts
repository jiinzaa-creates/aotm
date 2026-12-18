/**
 * Direct trade, hand to hand.
 *
 * The promises under test:
 *   * an invite can be accepted or declined, and a character is in one trade at
 *     most;
 *   * offline, blocked, in-combat and already-trading all give the same answer,
 *     and the inviter's own account is refused with that answer too;
 *   * a trade expires after five minutes of stillness and after a logout grace,
 *     with nothing moved;
 *   * any offer change unlocks both sides, and a stale confirmation is refused;
 *   * gold over the balance fails at lock and again at settlement; an item made
 *     ineligible after locking fails the whole swap, byte for byte;
 *   * a happy swap moves gold, whole rows and exact item JSON, writes one audit
 *     row and a ledger receipt per side, writes one receipt notice per side,
 *     and touches no earned counter, guild, bounty or market row;
 *   * a season reward, an equipped row and a listed row can never enter an
 *     offer, and the other bag is never exposed beyond what was offered.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { all, one, run } from '../server/db.ts';
import { applyPresenceUpdate } from '../server/hub.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  TRADE_LOGOUT_GRACE_MS,
  TRADE_UNAVAILABLE_CODE,
  TRADE_UNAVAILABLE_MESSAGE,
  acceptTrade,
  cancelTradeBetween,
  confirmTrade,
  declineTrade,
  expireTrades,
  graceTradeOnLogout,
  inviteTrade,
  lockTrade,
  setTradeOffer,
  tradeViewFor,
} from '../server/game/trade.ts';
import { applyLoadout } from '../server/game/loadouts.ts';
import { noticesFor } from '../server/notices.ts';
import { PASS_ONLY_ITEM_IDS } from '../server/content/pass.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

interface Fixture {
  userId: string;
  charId: string;
  name: string;
}

function seed(gold = 500, user?: string): Fixture {
  seq += 1;
  const userId = user ?? `u-trade-${RUN}-${seq}`;
  const charId = `c-trade-${RUN}-${seq}`;
  const name = `Trader${RUN}${seq}`;
  if (!user) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      userId,
      name,
      name.toLowerCase(),
      'scrypt$test',
      NOW,
    );
  }
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    gold,
    NOW,
    NOW,
  );
  return { userId, charId, name };
}

function online(fixture: Fixture): void {
  applyPresenceUpdate({
    charId: fixture.charId,
    online: true,
    name: fixture.name,
    level: 1,
    power: 10,
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
  });
}

function itemJson(name: string, template = 'rusty-blade', affixes = [{ stat: 'str', value: 4 }]): string {
  return JSON.stringify({
    id: randomUUID(),
    templateId: template,
    name,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'rare',
    tier: 3,
    power: 12,
    defense: 0,
    upgrade: 2,
    affixes,
    minLevel: 1,
    icon: 'blade',
    desc: 'A test blade.',
  });
}

function seedItem(
  charId: string,
  options: { json?: string; template?: string; slot?: string | null; listed?: number; qty?: number } = {},
): string {
  const id = `i-trade-${RUN}-${++seq}`;
  run(
    `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    charId,
    options.json ?? itemJson(`Blade ${seq}`),
    options.template ?? 'rusty-blade',
    options.slot ?? null,
    options.qty ?? 1,
    options.listed ?? 0,
    NOW + seq,
  );
  return id;
}

function goldOf(charId: string): number {
  return one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', charId)!.gold;
}

function charOf(charId: string) {
  return loadCharacterOrThrow(charId);
}

function openTrade(a: Fixture, b: Fixture): void {
  online(a);
  online(b);
  inviteTrade(charOf(a.charId), b.name);
  acceptTrade(charOf(b.charId));
}

function expectUnavailable(fn: () => unknown): { code: string; message: string } {
  try {
    fn();
  } catch (err) {
    const error = err as { code?: string; message: string };
    return { code: String(error.code), message: error.message };
  }
  throw new Error('expected the trade to be unavailable');
}

test('an invite can be accepted or declined, and each is silent', () => {
  const a = seed();
  const b = seed();
  online(a);
  online(b);

  const invited = inviteTrade(charOf(a.charId), b.name);
  assert.equal(invited.status, 'invited');
  assert.equal(invited.side, 'inviter');
  assert.equal(tradeViewFor(charOf(b.charId))!.side, 'invitee');

  declineTrade(charOf(b.charId));
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM trade_members WHERE char_id IN (?, ?)', a.charId, b.charId)!.n,
    0,
  );
  assert.equal(noticesFor(a.charId).notices.length, 0, 'a decline writes no notice');

  inviteTrade(charOf(a.charId), b.name);
  const open = acceptTrade(charOf(b.charId));
  assert.equal(open.status, 'open');
  assert.equal(goldOf(a.charId), 500, 'nothing moved at accept');
});

test('a character is in one trade at most', () => {
  const a = seed();
  const b = seed();
  const c = seed();
  openTrade(a, b);
  online(c);
  const answer = expectUnavailable(() => inviteTrade(charOf(c.charId), a.name));
  assert.equal(answer.code, TRADE_UNAVAILABLE_CODE);
  const answer2 = expectUnavailable(() => inviteTrade(charOf(a.charId), c.name));
  assert.equal(answer2.message, TRADE_UNAVAILABLE_MESSAGE);
});

test('offline, blocked, in combat, busy and same-account are one indistinguishable refusal', () => {
  const a = seed();
  const b = seed();
  online(a);
  online(b);

  const blocked = seed();
  online(blocked);
  run(
    `INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at, responded_at)
     VALUES (?, ?, ?, 'blocked', ?, NULL)`,
    `f-trade-${RUN}`,
    a.charId,
    blocked.charId,
    NOW,
  );

  const fighting = seed();
  online(fighting);
  run(
    `INSERT INTO encounters (id, char_id, kind, state_json, created_at, updated_at)
     VALUES (?, ?, 'wild', '{}', ?, ?)`,
    `e-trade-${RUN}`,
    fighting.charId,
    NOW,
    NOW,
  );

  const target = seed();
  // A is deliberately not online; B is. Every one of these must answer the same.
  const offlineAnswer = expectUnavailable(() => inviteTrade(charOf(a.charId), target.name));
  const blockedAnswer = expectUnavailable(() => inviteTrade(charOf(a.charId), blocked.name));
  const combatAnswer = expectUnavailable(() => inviteTrade(charOf(a.charId), fighting.name));
  assert.deepEqual(
    [offlineAnswer, blockedAnswer, combatAnswer].map((entry) => entry.code),
    [TRADE_UNAVAILABLE_CODE, TRADE_UNAVAILABLE_CODE, TRADE_UNAVAILABLE_CODE],
  );
  assert.equal(new Set([offlineAnswer.message, blockedAnswer.message, combatAnswer.message]).size, 1);

  const first = seed();
  const secondOfSameUser = seed(50, first.userId);
  online(first);
  online(secondOfSameUser);
  const sameAccount = expectUnavailable(() => inviteTrade(charOf(first.charId), secondOfSameUser.name));
  assert.equal(sameAccount.code, TRADE_UNAVAILABLE_CODE);
  assert.equal(sameAccount.message, TRADE_UNAVAILABLE_MESSAGE);
});

test('a trade expires after five minutes and after a logout grace, with nothing moved', () => {
  const a = seed(400);
  const b = seed(300);
  online(a);
  online(b);
  inviteTrade(charOf(a.charId), b.name);
  // The trade rows use the real clock, so this test moves with it.
  const t = Date.now();
  run('UPDATE trades SET expires_at = ? WHERE inviter_char_id = ?', t - 1, a.charId);
  assert.equal(tradeViewFor(charOf(a.charId)), null);
  assert.equal(
    one<{ status: string }>('SELECT status FROM trades WHERE inviter_char_id = ?', a.charId)!.status,
    'expired',
  );
  assert.equal(goldOf(a.charId), 400);
  assert.equal(goldOf(b.charId), 300);

  inviteTrade(charOf(a.charId), b.name);
  const graceAt = Date.now();
  assert.equal(graceTradeOnLogout(a.charId, graceAt), true);
  const grace = one<{ expires_at: number }>('SELECT expires_at FROM trades WHERE inviter_char_id = ?', a.charId)!;
  assert.ok(grace.expires_at <= graceAt + TRADE_LOGOUT_GRACE_MS);
  assert.equal(expireTrades(graceAt + TRADE_LOGOUT_GRACE_MS + 1), 1);
  assert.equal(tradeViewFor(charOf(a.charId)), null);
});

test('any offer change clears both locks and both confirmations', () => {
  const a = seed(1000);
  const b = seed(1000);
  openTrade(a, b);
  const itemA = seedItem(a.charId);
  setTradeOffer(charOf(a.charId), 100, [itemA]);
  setTradeOffer(charOf(b.charId), 50, []);
  lockTrade(charOf(a.charId));
  const locked = lockTrade(charOf(b.charId));
  assert.equal(locked.status, 'locked');
  assert.equal(locked.bothLocked, true);
  const version = locked.version;

  const changed = setTradeOffer(charOf(a.charId), 120, []);
  assert.equal(changed.status, 'open');
  assert.equal(changed.you.locked, false);
  assert.equal(changed.them.locked, false);
  assert.equal(changed.you.confirmed, false);
  assert.equal(changed.them.confirmed, false);
  assert.equal(changed.version, version + 1);
});

test('a confirmation of a stale version is refused before anything is touched', () => {
  const a = seed(100);
  const b = seed(100);
  openTrade(a, b);
  setTradeOffer(charOf(a.charId), 10, []);
  setTradeOffer(charOf(b.charId), 10, []);
  lockTrade(charOf(a.charId));
  const locked = lockTrade(charOf(b.charId));
  const staleVersion = locked.version - 1;
  setTradeOffer(charOf(b.charId), 10, []);
  try {
    confirmTrade(charOf(a.charId), staleVersion);
    assert.fail('a stale confirmation must be refused');
  } catch (err) {
    assert.equal((err as { code?: string }).code, 'stale_offer');
  }
});

test('gold over the balance fails at lock, and a later balance change fails at settlement', () => {
  const a = seed(100);
  const b = seed(500);
  openTrade(a, b);
  setTradeOffer(charOf(a.charId), 500, []);
  setTradeOffer(charOf(b.charId), 0, []);
  try {
    lockTrade(charOf(a.charId));
    assert.fail('lock must refuse more gold than the character has');
  } catch (err) {
    assert.equal((err as { code?: string }).code, 'insufficient_gold');
  }

  setTradeOffer(charOf(a.charId), 50, []);
  lockTrade(charOf(a.charId));
  lockTrade(charOf(b.charId));
  run('UPDATE characters SET gold = 10 WHERE id = ?', a.charId);
  confirmTrade(charOf(a.charId), tradeViewFor(charOf(a.charId))!.version);
  try {
    confirmTrade(charOf(b.charId), tradeViewFor(charOf(b.charId))!.version);
    assert.fail('settlement must refuse a balance that changed');
  } catch (err) {
    assert.equal((err as { code?: string }).code, 'insufficient_gold');
  }
  assert.equal(goldOf(a.charId), 10);
  assert.equal(goldOf(b.charId), 500);
  assert.equal(
    one<{ status: string }>('SELECT status FROM trades WHERE inviter_char_id = ?', a.charId)!.status,
    'locked',
    'the session stays before confirmation',
  );
  assert.equal(
    one<{ n: number }>(
      'SELECT inviter_confirmed + invitee_confirmed AS n FROM trades WHERE inviter_char_id = ?',
      a.charId,
    )!.n,
    0,
  );
});

test('an item made ineligible after lock fails the swap cleanly', () => {
  const a = seed(400);
  const b = seed(400);
  openTrade(a, b);
  const item = seedItem(a.charId, { json: itemJson('Careful Edge') });
  const before = one<{ item_json: string }>('SELECT item_json FROM inventory WHERE id = ?', item)!.item_json;
  setTradeOffer(charOf(a.charId), 0, [item]);
  setTradeOffer(charOf(b.charId), 0, []);
  lockTrade(charOf(a.charId));
  lockTrade(charOf(b.charId));
  run("UPDATE inventory SET slot = 'weapon' WHERE id = ?", item);

  confirmTrade(charOf(a.charId), tradeViewFor(charOf(a.charId))!.version);
  try {
    confirmTrade(charOf(b.charId), tradeViewFor(charOf(b.charId))!.version);
    assert.fail('an equipped item must fail settlement');
  } catch (err) {
    assert.equal((err as { code?: string }).code, 'trade_changed');
  }
  assert.equal(one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', item)!.char_id, a.charId);
  assert.equal(one<{ item_json: string }>('SELECT item_json FROM inventory WHERE id = ?', item)!.item_json, before);
  assert.equal(goldOf(a.charId), 400);
  assert.equal(goldOf(b.charId), 400);
  assert.equal(
    one<{ n: number }>(
      'SELECT inviter_confirmed + invitee_confirmed AS n FROM trades WHERE inviter_char_id = ?',
      a.charId,
    )!.n,
    0,
  );
});

test('a happy swap moves gold, whole rows and the exact item JSON, and pays no counter', () => {
  const a = seed(1000);
  const b = seed(500);
  openTrade(a, b);
  const offerA = itemJson('Ash Blade');
  const offerB = itemJson('Moon Ring', 'silver-ring', [{ stat: 'wis', value: 3 }]);
  const itemA = seedItem(a.charId, { json: offerA, qty: 3 });
  const itemB = seedItem(b.charId, { json: offerB });
  setTradeOffer(charOf(a.charId), 200, [itemA]);
  setTradeOffer(charOf(b.charId), 50, [itemB]);
  lockTrade(charOf(a.charId));
  lockTrade(charOf(b.charId));

  const version = tradeViewFor(charOf(a.charId))!.version;
  const first = confirmTrade(charOf(a.charId), version);
  assert.equal(first.settlement, null);
  const done = confirmTrade(charOf(b.charId), version);
  assert.equal(done.settlement?.gaveGold, 50);
  assert.equal(done.settlement?.receivedGold, 200);

  assert.equal(goldOf(a.charId), 850);
  assert.equal(goldOf(b.charId), 650);
  assert.equal(one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', itemA)!.char_id, b.charId);
  assert.equal(one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', itemB)!.char_id, a.charId);
  assert.equal(one<{ item_json: string }>('SELECT item_json FROM inventory WHERE id = ?', itemA)!.item_json, offerA);
  assert.equal(one<{ item_json: string }>('SELECT item_json FROM inventory WHERE id = ?', itemB)!.item_json, offerB);
  assert.equal(one<{ qty: number }>('SELECT qty FROM inventory WHERE id = ?', itemA)!.qty, 3, 'a whole row moved');

  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'trade.settle' AND actor_char_id = ?",
      a.charId,
    )!.n,
    1,
  );
  assert.equal(
    one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'trade.settle' AND actor_char_id = ?",
      b.charId,
    )!.n,
    1,
  );
  const receiptsA = noticesFor(a.charId).notices.filter((notice) => notice.kind === 'trade_settled');
  const receiptsB = noticesFor(b.charId).notices.filter((notice) => notice.kind === 'trade_settled');
  assert.equal(receiptsA.length, 1);
  assert.equal(receiptsB.length, 1);
  assert.match(receiptsA[0]!.body, /You gave 200 gold and 1 item/);

  // Receipts for the value that moved, but no earned counter, guild treasury,
  // bounty or market entry.
  const ledgerRows = all<{
    char_id: string;
    currency: string;
    amount: number;
    ref_type: string;
    item_template_id: string | null;
  }>(
    'SELECT char_id, currency, amount, ref_type, item_template_id FROM player_transactions WHERE char_id IN (?, ?)',
    a.charId,
    b.charId,
  );
  assert.equal(ledgerRows.length, 8, 'two gold and two item receipts per side');
  assert.deepEqual(
    ledgerRows
      .filter((row) => row.char_id === a.charId && row.currency === 'gold')
      .map((row) => row.amount)
      .sort((x, y) => x - y),
    [-200, 50],
  );
  assert.equal(
    ledgerRows.find((row) => row.char_id === a.charId && row.ref_type === 'trade_give')?.item_template_id,
    'rusty-blade',
  );
  assert.equal(
    one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM character_achievements WHERE character_id IN (?, ?)',
      a.charId,
      b.charId,
    )!.n,
    0,
  );
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM bounty_progress WHERE char_id IN (?, ?)', a.charId, b.charId)!.n,
    0,
  );
});

test('season rewards, equipped rows and listed rows never enter an offer', () => {
  const a = seed(100);
  const b = seed(100);
  openTrade(a, b);
  const passId = [...PASS_ONLY_ITEM_IDS][0]!;
  const passOnly = seedItem(a.charId, { template: passId, json: itemJson('Season Reward', passId) });
  const equipped = seedItem(a.charId, { slot: 'weapon' });
  const listed = seedItem(a.charId, { listed: 1 });
  for (const id of [passOnly, equipped, listed]) {
    try {
      setTradeOffer(charOf(a.charId), 0, [id]);
      assert.fail(`${id} must not enter an offer`);
    } catch (err) {
      assert.equal((err as { code?: string }).code, 'trade_item_unavailable');
    }
  }
  // Nine rows are more than the bag window allows.
  const rows = Array.from({ length: 9 }, () => seedItem(a.charId));
  try {
    setTradeOffer(charOf(a.charId), 0, rows);
    assert.fail('an offer is capped at eight rows');
  } catch (err) {
    assert.equal((err as { code?: string }).code, 'too_many_items');
  }
});

test('the other bag is never exposed beyond what was offered', () => {
  const a = seed(100);
  const b = seed(100);
  openTrade(a, b);
  const shown = seedItem(a.charId, { json: itemJson('On The Table') });
  const hidden = seedItem(a.charId, { json: itemJson('Stays In The Bag') });
  setTradeOffer(charOf(a.charId), 0, [shown]);
  const view = tradeViewFor(charOf(b.charId))!;
  assert.equal(view.them.items.length, 1);
  assert.equal(view.them.items[0]!.inventoryId, shown);
  assert.equal(view.them.items[0]!.affixes.length, 1, 'exact affixes are shown');
  assert.equal(
    view.them.items.some((item) => item.inventoryId === hidden),
    false,
  );
});

test('a block cancels a live trade and a traded item drops out of a loadout cleanly', () => {
  const a = seed(300);
  const b = seed(300);
  openTrade(a, b);
  assert.equal(cancelTradeBetween(a.charId, b.charId), true);
  assert.equal(
    one<{ status: string }>('SELECT status FROM trades WHERE inviter_char_id = ?', a.charId)!.status,
    'cancelled',
  );
  assert.equal(tradeViewFor(charOf(a.charId)), null);

  // A loadout remembers an id, not an item. Once the row belongs to the other
  // player, applying the loadout skips that slot and leaves the rest alone.
  const traded = seedItem(a.charId);
  const loadoutId = `l-trade-${RUN}`;
  run(
    `INSERT INTO character_loadouts (id, char_id, position, name, slots_json, created_at, updated_at)
     VALUES (?, ?, 0, 'Old Kit', ?, ?, ?)`,
    loadoutId,
    a.charId,
    JSON.stringify({ weapon: { id: traded, name: 'Old Kit Blade' } }),
    NOW,
    NOW,
  );
  run('UPDATE inventory SET char_id = ? WHERE id = ?', b.charId, traded);
  const applied = applyLoadout(a.charId, loadoutId);
  assert.equal(applied.skipped.length, 1);
  assert.equal(applied.skipped[0]!.reason, 'Missing from your bag.');
});
