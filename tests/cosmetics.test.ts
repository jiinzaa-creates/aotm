/**
 * Cosmetics store: catalog integrity, purchase, ownership and equip rules.
 *
 * These run against the throwaway database supplied by `scripts/test.mjs`. The
 * point is the boundary: the server decides the price, the gold leaves in the
 * same transaction that records the purchase, an equip is refused unless the
 * account owns the item, one cosmetic per slot, and no cosmetic changes a stat.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { COSMETICS, COSMETIC_BY_ID, COSMETIC_SLOTS } from '../server/content/cosmetics.ts';
import { validateContent } from '../server/content/index.ts';
import {
  buyCosmetic,
  cosmeticsFor,
  equippedCosmetics,
  equipCosmetic,
  unequipCosmetic,
} from '../server/game/cosmetics.ts';
import { derivedFor, loadCharacterOrThrow } from '../server/game/character.ts';
import { HttpError } from '../server/errors.ts';

const NOW = Date.now();
let seq = 0;

function seedCharacter(gold = 10_000, userId?: string): { userId: string; charId: string } {
  seq += 1;
  const user = userId ?? `u-cos-${seq}`;
  const charId = `c-cos-${seq}`;
  const name = `Cosmetic Tester ${seq}`;
  if (!userId) {
    run(
      'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      user,
      name,
      name.toLowerCase(),
      'scrypt$test',
      NOW,
    );
  }
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId };
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return err.code;
    throw err;
  }
  return 'no_error';
}

test('the catalog is valid and every slot has items', () => {
  assert.deepEqual(validateContent(), []);
  assert.equal(new Set(COSMETICS.map((c) => c.id)).size, COSMETICS.length);
  for (const cosmetic of COSMETICS) {
    if (cosmetic.source === 'store') {
      assert.ok(Number.isInteger(cosmetic.price) && cosmetic.price > 0, `${cosmetic.id} price`);
      assert.equal(cosmetic.season, undefined, `${cosmetic.id} gold store item has no season`);
    } else if (cosmetic.source === 'shards') {
      assert.equal(cosmetic.price, 0, `${cosmetic.id} shard item costs no gold`);
      assert.ok(Number.isInteger(cosmetic.shardPrice) && (cosmetic.shardPrice ?? 0) > 0, `${cosmetic.id} shard price`);
      assert.equal(cosmetic.season, undefined, `${cosmetic.id} shard item has no season`);
    } else if (cosmetic.source === 'founder') {
      assert.equal(cosmetic.price, 0, `${cosmetic.id} founder item costs no gold`);
      assert.equal(cosmetic.season, undefined, `${cosmetic.id} founder item has no season`);
    } else {
      assert.equal(cosmetic.price, 0, `${cosmetic.id} pass reward costs nothing`);
      assert.match(cosmetic.season ?? '', /^s\d+$/, `${cosmetic.id} season tag`);
    }
    assert.ok(
      COSMETIC_SLOTS.some((slot) => slot.id === cosmetic.slot),
      `${cosmetic.id} slot`,
    );
    assert.match(cosmetic.colors[0], /^#[0-9a-f]{6}$/i);
    assert.match(cosmetic.colors[1], /^#[0-9a-f]{6}$/i);
  }
  for (const slot of COSMETIC_SLOTS) {
    assert.ok(
      COSMETICS.some((c) => c.slot === slot.id),
      `${slot.id} has no items`,
    );
  }
});

test('buying deducts the catalog price and records ownership and audit', () => {
  const { charId } = seedCharacter(5_000);
  const def = COSMETIC_BY_ID.get('ashen-duelist')!;
  const before = loadCharacterOrThrow(charId);

  const result = buyCosmetic(charId, def.id);
  assert.equal(result.character.gold, before.gold - def.price);
  assert.equal(loadCharacterOrThrow(charId).gold, before.gold - def.price);

  const owned = one<{ price_paid: number }>(
    'SELECT price_paid FROM cosmetic_owned WHERE user_id = ? AND cosmetic_id = ?',
    before.userId,
    def.id,
  );
  assert.equal(owned?.price_paid, def.price);

  const audited = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE actor_char_id = ? AND event = 'cosmetic.buy'",
    charId,
  );
  assert.ok(audited, 'the purchase is in the audit log');
  assert.equal(JSON.parse(audited!.detail_json).cosmeticId, def.id);

  const view = cosmeticsFor(loadCharacterOrThrow(charId));
  assert.equal(view.items.find((item) => item.id === def.id)?.owned, true);
  assert.equal(view.gold, before.gold - def.price);
});

test('a second purchase is refused and gold is unchanged', () => {
  const { charId } = seedCharacter(5_000);
  const def = COSMETIC_BY_ID.get('ember-aura')!;
  buyCosmetic(charId, def.id);
  const gold = loadCharacterOrThrow(charId).gold;

  assert.equal(
    codeOf(() => buyCosmetic(charId, def.id)),
    'already_owned',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, gold);
});

test('a purchase without enough gold is refused', () => {
  const { charId } = seedCharacter(10);
  const def = COSMETIC_BY_ID.get('void-hermit')!;
  assert.equal(
    codeOf(() => buyCosmetic(charId, def.id)),
    'insufficient_gold',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, 10);
  assert.equal(one('SELECT 1 AS ok FROM cosmetic_owned WHERE cosmetic_id = ?', def.id), undefined);
});

test('a pass reward cannot be bought for gold', () => {
  const { charId } = seedCharacter(10_000);
  const gold = loadCharacterOrThrow(charId).gold;
  assert.equal(
    codeOf(() => buyCosmetic(charId, 'ember-initiate')),
    'not_for_sale',
  );
  assert.equal(loadCharacterOrThrow(charId).gold, gold);
  assert.equal(one('SELECT 1 AS ok FROM cosmetic_owned WHERE cosmetic_id = ?', 'ember-initiate'), undefined);
});

test('an unknown cosmetic is refused', () => {
  const { charId } = seedCharacter(5_000);
  assert.equal(
    codeOf(() => buyCosmetic(charId, 'not-a-cosmetic')),
    'no_cosmetic',
  );
  assert.equal(
    codeOf(() => equipCosmetic(charId, 'not-a-cosmetic')),
    'no_cosmetic',
  );
});

test('equipping an unowned cosmetic is refused', () => {
  const { charId } = seedCharacter(5_000);
  assert.equal(
    codeOf(() => equipCosmetic(charId, 'tidecaller-robes')),
    'not_owned',
  );
  assert.equal(equippedCosmetics(charId).length, 0);
});

test('one cosmetic per slot: equipping a second outfit replaces the first', () => {
  const { charId } = seedCharacter(5_000);
  const first = COSMETIC_BY_ID.get('ashen-duelist')!;
  const second = COSMETIC_BY_ID.get('tidecaller-robes')!;
  buyCosmetic(charId, first.id);
  buyCosmetic(charId, second.id);

  equipCosmetic(charId, first.id);
  assert.equal(cosmeticsFor(loadCharacterOrThrow(charId)).equipped.outfit, first.id);

  equipCosmetic(charId, second.id);
  const view = cosmeticsFor(loadCharacterOrThrow(charId));
  assert.equal(view.equipped.outfit, second.id);
  assert.equal(view.items.find((item) => item.id === first.id)?.equipped, false);
  assert.deepEqual(
    equippedCosmetics(charId).map((item) => item.id),
    [second.id],
  );
});

test('unequipping clears the slot and an empty slot is refused', () => {
  const { charId } = seedCharacter(5_000);
  const def = COSMETIC_BY_ID.get('star-moth')!;
  buyCosmetic(charId, def.id);
  equipCosmetic(charId, def.id);

  unequipCosmetic(charId, 'mount');
  assert.equal(cosmeticsFor(loadCharacterOrThrow(charId)).equipped.mount, null);
  assert.equal(
    codeOf(() => unequipCosmetic(charId, 'mount')),
    'empty_slot',
  );
});

test('ownership is account-wide and equipping is per character', () => {
  const first = seedCharacter(5_000);
  const second = seedCharacter(0, first.userId);
  const def = COSMETIC_BY_ID.get('bronze-laurel')!;

  buyCosmetic(first.charId, def.id);
  equipCosmetic(first.charId, def.id);

  const other = cosmeticsFor(loadCharacterOrThrow(second.charId));
  assert.equal(other.items.find((item) => item.id === def.id)?.owned, true, 'the second character owns it');
  assert.equal(other.equipped.frame, null, 'but does not wear it');
  assert.equal(equippedCosmetics(second.charId).length, 0);
});

test('a cosmetic never changes a derived stat', () => {
  const { charId } = seedCharacter(20_000);
  const before = derivedFor(loadCharacterOrThrow(charId));
  for (const id of ['void-hermit', 'obsidian-stag', 'eclipse-ring', 'astral-seal']) {
    const def = COSMETIC_BY_ID.get(id)!;
    buyCosmetic(charId, def.id);
    equipCosmetic(charId, def.id);
  }
  const after = derivedFor(loadCharacterOrThrow(charId));
  assert.equal(after.power, before.power);
  assert.equal(after.attack, before.attack);
  assert.equal(after.defense, before.defense);
  assert.equal(after.maxHp, before.maxHp);
  assert.equal(equippedCosmetics(charId).length, 4);
});
