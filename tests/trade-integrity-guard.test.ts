import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { one, run } from '../server/db.ts';
import { applyPresenceUpdate } from '../server/hub.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  acceptTrade,
  confirmTrade,
  inviteTrade,
  lockTrade,
  setTradeOffer,
  tradeViewFor,
} from '../server/game/trade.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(gold = 500): { charId: string; name: string } {
  seq += 1;
  const userId = `u-tradeguard-${RUN}-${seq}`;
  const charId = `c-tradeguard-${RUN}-${seq}`;
  const name = `Guard${RUN}${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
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
  return { charId, name };
}

function online(charId: string, name: string): void {
  applyPresenceUpdate({ charId, online: true, name, level: 1, power: 10, worldId: 'crossroads', locationId: 'nexus-plaza' });
}

function itemJson(name: string): string {
  return JSON.stringify({
    id: randomUUID(),
    templateId: 'rusty-blade',
    name,
    slot: 'weapon',
    kind: 'weapon',
    rarity: 'rare',
    tier: 3,
    power: 12,
    defense: 0,
    upgrade: 2,
    affixes: [{ stat: 'str', value: 4 }],
    minLevel: 1,
    icon: 'blade',
    desc: 'A test blade.',
  });
}

test('an offered item changed after locking fails the swap', () => {
  const a = seed(1000);
  const b = seed(1000);
  online(a.charId, a.name);
  online(b.charId, b.name);
  inviteTrade(loadCharacterOrThrow(a.charId), b.name);
  acceptTrade(loadCharacterOrThrow(b.charId));

  const itemId = `i-tradeguard-${RUN}-${++seq}`;
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?)',
    itemId,
    a.charId,
    itemJson('Locked Blade'),
    'rusty-blade',
    1,
    NOW,
  );

  setTradeOffer(loadCharacterOrThrow(a.charId), 0, [itemId]);
  setTradeOffer(loadCharacterOrThrow(b.charId), 0, []);
  lockTrade(loadCharacterOrThrow(a.charId));
  const locked = lockTrade(loadCharacterOrThrow(b.charId));
  const version = locked.version;

  const originalJson = one<{ item_json: string }>('SELECT item_json FROM inventory WHERE id = ?', itemId)!.item_json;
  const changed = JSON.stringify({ ...JSON.parse(originalJson), upgrade: 9 });
  run('UPDATE inventory SET item_json = ?, qty = 2 WHERE id = ?', changed, itemId);

  confirmTrade(loadCharacterOrThrow(a.charId), version);
  let thrown: { code?: string } | null = null;
  try {
    confirmTrade(loadCharacterOrThrow(b.charId), version);
  } catch (err) {
    thrown = err as { code?: string };
  }
  assert.ok(thrown, 'settlement must refuse the changed item');
  assert.equal(thrown!.code, 'trade_changed');
  assert.equal(one<{ char_id: string }>('SELECT char_id FROM inventory WHERE id = ?', itemId)!.char_id, a.charId);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', a.charId)!.gold, 1000);
  assert.equal(one<{ gold: number }>('SELECT gold FROM characters WHERE id = ?', b.charId)!.gold, 1000);
});