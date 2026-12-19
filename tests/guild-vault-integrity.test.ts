/**
 * Guild vault integrity: shared storage must not duplicate, destroy or leak value.
 *
 * These tests pin the Batch 268 fixes:
 *   - a kept or season-reward item cannot be slipped into the shared vault;
 *   - a deposit that loses the race for its own inventory row rolls back instead
 *     of leaving the item in both places;
 *   - a withdrawal re-reads the vault row and records exactly what left;
 *   - the ledger amount matches the movement.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  depositItemToGuild,
  withdrawItemFromGuild,
  guildForChar,
} from '../server/game/guild.ts';

const BASE = Date.now() - 500_000;
let seq = 0;

function suffix(): string {
  seq += 1;
  return `${Date.now().toString(36)}-${seq}`;
}

function seedCharacter(): { id: string; name: string } {
  const n = suffix();
  const userId = `u-vault-${n}`;
  const id = `c-vault-${n}`;
  const name = `Vault ${n}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    `User${n}`,
    `user${n}`.toLowerCase(),
    'scrypt$test',
    BASE,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', 1000, ?, ?)`,
    id,
    userId,
    name,
    name.toLowerCase(),
    BASE,
    BASE,
  );
  return { id, name };
}

function seedGuild(charId: string): string {
  const n = suffix();
  const guildId = `g-vault-${n}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    guildId,
    `Vault guild ${n}`,
    `vault guild ${n}`.toLowerCase(),
    `V${Math.random().toString(36).slice(2, 5)}`.toUpperCase(),
    `v${Math.random().toString(36).slice(2, 5)}`.toLowerCase(),
    charId,
    BASE,
    BASE,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'officer', 0, 0, ?)",
    guildId,
    charId,
    BASE,
  );
  return guildId;
}

function insertInventory(charId: string, item: Record<string, unknown>, qty = 1, kept = 0): string {
  const id = randomUUID();
  run(
    'INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, kept, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?, ?)',
    id,
    charId,
    JSON.stringify(item),
    String(item.templateId ?? ''),
    qty,
    kept,
    BASE,
  );
  return id;
}

const baseItem = (templateId = 'test-vault-blade') => ({
  id: randomUUID(),
  templateId,
  name: 'Vault Blade',
  slot: 'weapon',
  kind: 'weapon',
  rarity: 'common',
  tier: 1,
  power: 4,
  defense: 0,
  upgrade: 0,
  affixes: [],
  minLevel: 1,
  icon: 'blade',
  desc: 'A plain synthetic test blade.',
});

test('a kept item cannot be deposited into the vault', () => {
  const char = seedCharacter();
  const guildId = seedGuild(char.id);
  assert.ok(guildId);
  const inventoryId = insertInventory(char.id, baseItem(), 1, 1);

  assert.throws(
    () => depositItemToGuild(loadCharacterOrThrow(char.id), inventoryId),
    (err: Error & { code?: string }) => err.code === 'no_item',
  );

  const stillThere = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ?', inventoryId)!.n;
  assert.equal(stillThere, 1, 'the kept item stays in the bag');
  const vaultCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE guild_id = ?', guildId)!.n;
  assert.equal(vaultCount, 0, 'nothing reached the vault');
});

test('a season reward cannot be deposited into the vault', () => {
  const char = seedCharacter();
  const guildId = seedGuild(char.id);
  assert.ok(guildId);
  const item = baseItem('ember-archive-blade');
  const inventoryId = insertInventory(char.id, item, 1, 0);

  assert.throws(
    () => depositItemToGuild(loadCharacterOrThrow(char.id), inventoryId),
    (err: Error & { code?: string }) => err.code === 'not_sellable',
  );

  const stillThere = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ?', inventoryId)!.n;
  assert.equal(stillThere, 1, 'the season reward stays in the bag');
  const vaultCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE guild_id = ?', guildId)!.n;
  assert.equal(vaultCount, 0, 'nothing reached the vault');
});

test('a deposit that loses its inventory row rolls back instead of duplicating', () => {
  const char = seedCharacter();
  const guildId = seedGuild(char.id);
  assert.ok(guildId);
  const inventoryId = insertInventory(char.id, baseItem(), 1, 0);

  // First deposit succeeds.
  const view = depositItemToGuild(loadCharacterOrThrow(char.id), inventoryId);
  assert.equal(view.bankSlotsUsed, 1, 'the first deposit lands');
  // The inventory row is gone.
  const after = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ?', inventoryId)!.n;
  assert.equal(after, 0, 'the item left the bag');

  // A second deposit of the same (now missing) id is refused and changes nothing.
  assert.throws(
    () => depositItemToGuild(loadCharacterOrThrow(char.id), inventoryId),
    (err: Error & { code?: string }) => err.code === 'no_item',
  );
  const vaultCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE guild_id = ?', guildId)!.n;
  assert.equal(vaultCount, 1, 'no duplicate row was created');
});

test('a withdrawal re-reads the vault row and logs the exact quantity', () => {
  const char = seedCharacter();
  const guildId = seedGuild(char.id);
  assert.ok(guildId);
  const inventoryId = insertInventory(char.id, baseItem(), 3, 0);

  const deposited = depositItemToGuild(loadCharacterOrThrow(char.id), inventoryId);
  const bankId = deposited.bank[0]!.id;
  const beforeLog = guildForChar(char.id)!.logTotal;

  const withdrawn = withdrawItemFromGuild(loadCharacterOrThrow(char.id), bankId);
  assert.equal(withdrawn.bankSlotsUsed, 0, 'the vault row is gone');

  const invCount = one<{ total: number | null }>('SELECT SUM(qty) AS total FROM inventory WHERE char_id = ? AND template_id = ?', char.id, 'test-vault-blade')!.total;
  assert.equal(invCount, 3, 'all three units return to the bag');

  const afterLog = guildForChar(char.id)!.logTotal;
  assert.equal(afterLog, beforeLog + 1, 'exactly one withdrawal movement is logged');
  const last = guildForChar(char.id)!.log[0]!;
  assert.equal(last.action, 'withdraw');
  assert.equal(last.amount, 3, 'the ledger amount matches the moved quantity');

  // vault row gone
  const vaultCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', bankId)!.n;
  assert.equal(vaultCount, 0);
});

test('a season reward in the vault cannot be withdrawn by another member', () => {
  const owner = seedCharacter();
  const other = seedCharacter();
  const guildId = seedGuild(owner.id);
  // seat the other member
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'member', 0, 0, ?)",
    guildId,
    other.id,
    BASE,
  );
  const item = baseItem('ember-archive-blade');
  const bankId = randomUUID();
  run(
    'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, 1, ?, ?)',
    bankId,
    guildId,
    JSON.stringify(item),
    owner.id,
    BASE,
  );

  assert.throws(
    () => withdrawItemFromGuild(loadCharacterOrThrow(other.id), bankId),
    (err: Error & { code?: string }) => err.code === 'not_sellable',
  );
  const vaultCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', bankId)!.n;
  assert.equal(vaultCount, 1, 'the season reward stays in the vault');
});

test('a recruit cannot withdraw from the vault', () => {
  const leader = seedCharacter();
  const recruit = seedCharacter();
  const guildId = seedGuild(leader.id);
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, 'recruit', 0, 0, ?)",
    guildId,
    recruit.id,
    BASE,
  );
  const bankId = randomUUID();
  const item = baseItem();
  run(
    'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, 1, ?, ?)',
    bankId,
    guildId,
    JSON.stringify(item),
    leader.id,
    BASE,
  );

  assert.throws(
    () => withdrawItemFromGuild(loadCharacterOrThrow(recruit.id), bankId),
    (err: Error & { code?: string }) => err.code === 'not_allowed',
  );
  const vaultCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', bankId)!.n;
  assert.equal(vaultCount, 1, 'the item stays in the vault');
});
