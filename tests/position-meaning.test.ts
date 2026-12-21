/**
 * Guard: where a row sits means the same thing everywhere.
 *
 * Batch 657. Lists must sort the way their labels say, keep the server's order
 * (including tie-breaks, so cursor pages never repeat or skip a row), and state
 * any rule that moves a row ahead of the chosen sort.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, run } from '../server/db.ts';
import { inventoryView, myListings } from '../server/game/inventory.ts';
import { completedQuestViews } from '../server/game/quests.ts';
import { NOTES } from '../server/content/notes.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');

const RUN = Math.random().toString(36).slice(2, 8);
const NOW = Date.UTC(2026, 11, 21, 9, 0, 0);
let seq = 0;

function seedCharacter(): string {
  seq += 1;
  const userId = `u-pos-${RUN}-${seq}`;
  const charId = `c-pos-${RUN}-${seq}`;
  const name = `Pos${RUN}${seq}`;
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
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', 5000, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  return charId;
}

function itemJson(name: string): string {
  return JSON.stringify({
    id: randomUUID(),
    templateId: 'rusty-blade',
    name,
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
    desc: 'Position test item.',
  });
}

function addRow(charId: string, id: string, createdAt: number, slot: string | null, listed = 0): void {
  run(
    `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    id,
    charId,
    itemJson(`Row ${id}`),
    'rusty-blade',
    slot,
    listed,
    createdAt,
  );
}

test('owned items arrive in pickup order, oldest first and newest last, worn gear included', () => {
  const charId = seedCharacter();
  const base = `i-pos-${RUN}`;
  // Inserted out of order on purpose: worn rows used to be grouped ahead of the bag.
  addRow(charId, `${base}-e`, 4000, null);
  addRow(charId, `${base}-c`, 3000, 'head');
  addRow(charId, `${base}-a`, 1000, 'weapon');
  addRow(charId, `${base}-d`, 4000, null);
  addRow(charId, `${base}-b`, 2000, null);

  const first = inventoryView(charId);
  const ids = first.items.map((item) => item.inventoryId);
  assert.deepEqual(ids, [`${base}-a`, `${base}-b`, `${base}-c`, `${base}-d`, `${base}-e`]);
  assert.equal(first.equipped.weapon?.inventoryId, `${base}-a`, 'the worn weapon is still the equipped one');
  assert.equal(first.equipped.head?.inventoryId, `${base}-c`, 'the worn helm is still the equipped one');

  const second = inventoryView(charId);
  assert.deepEqual(
    second.items.map((item) => item.inventoryId),
    ids,
    'reading again keeps the same order, tied moments included',
  );
});

test('your own market listings keep the board order: newest first, id breaking a tied moment', () => {
  const charId = seedCharacter();
  const charName = all<{ name: string }>('SELECT name FROM characters WHERE id = ?', charId)[0]!.name;
  const invBase = `i-pos-m-${RUN}`;
  const mktBase = `m-pos-${RUN}`;
  addRow(charId, `${invBase}-a`, 1000, null, 1);
  addRow(charId, `${invBase}-b`, 2000, null, 1);
  addRow(charId, `${invBase}-c`, 3000, null, 1);
  const insertListing = (id: string, itemId: string, createdAt: number) =>
    run(
      `INSERT INTO market (id, seller_char_id, seller_name, item_id, price, created_at, status)
       VALUES (?, ?, ?, ?, 100, ?, 'open')`,
      id,
      charId,
      charName,
      itemId,
      createdAt,
    );
  // a and b share a millisecond; c is newer.
  insertListing(`${mktBase}-a`, `${invBase}-a`, 5000);
  insertListing(`${mktBase}-b`, `${invBase}-b`, 5000);
  insertListing(`${mktBase}-c`, `${invBase}-c`, 6000);

  const expected = [`${mktBase}-c`, `${mktBase}-b`, `${mktBase}-a`];
  assert.deepEqual(myListings(charId).map((row) => row.id), expected);
  assert.deepEqual(
    myListings(charId).map((row) => row.id),
    expected,
    'reading again keeps the same order',
  );
});

test('completed quests list the newest turn-in first and hold still between reads', () => {
  const charId = seedCharacter();
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, 'glass-lights', 'claimed', '{}', 1000, 2000)`,
    `q-pos-${RUN}-1`,
    charId,
  );
  run(
    `INSERT INTO quests (id, char_id, quest_id, status, progress_json, accepted_at, completed_at)
     VALUES (?, ?, 'ledger-hooks', 'claimed', '{}', 1100, 3000)`,
    `q-pos-${RUN}-2`,
    charId,
  );
  const expected = ['ledger-hooks', 'glass-lights'];
  assert.deepEqual(completedQuestViews(charId).map((quest) => quest.id), expected);
  assert.deepEqual(
    completedQuestViews(charId).map((quest) => quest.id),
    expected,
    'reading again keeps the same order',
  );
});

test('guild contributors sort by the server cursor tie-break, not by display name', () => {
  const guild = read('web/src/panels/Guild.tsx');
  assert.match(guild, /function contributorId\(entry: ExpeditionContributorView\): string \{/);
  assert.match(guild, /const compareContributors = \(a: ExpeditionContributorView, b: ExpeditionContributorView\): number => \{|function compareContributors\(a: ExpeditionContributorView, b: ExpeditionContributorView\): number \{/);
  assert.match(guild, /return b\.points - a\.points \|\| contributorId\(a\)\.localeCompare\(contributorId\(b\)\);/);
  assert.doesNotMatch(
    guild,
    /\.sort\(\(a, b\) => b\.points - a\.points \|\| a\.name\.localeCompare\(b\.name\)\)/,
    'a name tie-break contradicts the server char_id tie-break and stalls the next page',
  );
  assert.match(guild, /ordered by points, highest first/);
});

test('rules that move a row ahead of the chosen sort are printed on the panel', () => {
  const quests = read('web/src/panels/Quests.tsx');
  assert.match(quests, /Grouped by world\. Ready-to-claim quests come first inside each world, then the chosen sort\./);
  assert.match(quests, /turned in\$\{completed\.length > 1 \? ' · newest first' : ''\}/);

  const cross = read('web/src/panels/CrossBoss.tsx');
  assert.match(cross, /Rifts with a door in your world come first, and rifts\s+that are already down sit at the bottom of this page\./);
  assert.match(cross, /Number\(doorHere\(b\)\) - Number\(doorHere\(a\)\)/, 'the disclosed order matches the comparator');

  const inventory = read('web/src/panels/Inventory.tsx');
  assert.match(
    inventory,
    /if \(craftOrder === 'ready' && a\.can !== b\.can\) return a\.can \? -1 : 1;/,
    'Craftable first puts craftable recipes at the top of the whole bench',
  );
  assert.match(
    inventory,
    /server sends every\s*\/\/\s*owned row in pickup order, oldest first and newest last/,
    'the Newest sort comment matches the server acquisition order',
  );

  const explore = read('web/src/panels/Explore.tsx');
  assert.match(explore, /items · newest last/);
});

test('the What\'s New feed names the order fixes', () => {
  const orderNote = NOTES.find((note) => note.id === '2026-12-21-orders-match-their-labels');
  assert.ok(orderNote, 'the order note stays in the What\'s New feed');
  assert.equal(orderNote.date, '2026-12-21');
  assert.match(orderNote.body, /newest turn-in first/);
  assert.match(orderNote.body, /pickup order/);
});
