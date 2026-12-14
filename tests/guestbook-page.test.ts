/**
 * A house guestbook with more than twenty-five notes.
 *
 * The door used to show only the newest twenty-five and promise "the server
 * keeps the rest" with no way to read them. These tests prove that every note is
 * reachable by paging, that the order stays fixed across pages (including a tied
 * signing moment), and that the owner and a visitor read the same book.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { one, run } from '../server/db.ts';
import { buyHouse } from '../server/game/housing.ts';
import { guestbookPage, GUESTBOOK_PAGE_SIZE } from '../server/game/guestbook.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';

const NOW = Date.UTC(2026, 0, 10, 12);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(gold = 0): { charId: string; name: string } {
  seq += 1;
  const user = `u-gbpage-${RUN}-${seq}`;
  const charId = `c-gbpage-${RUN}-${seq}`;
  const name = `Gb Page ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'street-orphan', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { charId, name };
}

const owner = seedCharacter(20_000);
buyHouse(owner.charId, 'townhouse');

// Thirty notes: twenty-eight distinct signing moments plus two that share a
// moment, so the tiebreaker has something to order.
const TOTAL = 30;
const visitors: { charId: string; name: string }[] = [];
for (let i = 0; i < TOTAL; i += 1) {
  const v = seedCharacter(0);
  visitors.push(v);
  const at = 1000 + Math.floor(i / 2) * 10; // ties in pairs
  run(
    `INSERT INTO house_guestbook (id, house_char_id, visitor_char_id, visitor_name, note, visited_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    `g-${RUN}-${String(i).padStart(2, '0')}`,
    owner.charId,
    v.charId,
    v.name,
    `note ${i}`,
    at,
  );
}

after(() => {
  run('DELETE FROM house_guestbook WHERE house_char_id = ?', owner.charId);
  run('DELETE FROM houses WHERE char_id = ?', owner.charId);
});

function walk(ownerName: string): { entries: { visitorName: string; note: string; at: number; cursor: string }[]; total: number; pages: number } {
  const allEntries: { visitorName: string; note: string; at: number; cursor: string }[] = [];
  let before: string | null = null;
  let pages = 0;
  let safety = 0;
  let total = 0;
  while (safety < 10) {
    const page = guestbookPage(ownerName, before);
    total = page.total;
    pages += 1;
    if (page.entries.length === 0) break;
    allEntries.push(...page.entries);
    before = page.entries[page.entries.length - 1]!.cursor;
    safety += 1;
    if (page.entries.length < page.pageSize) break;
  }
  return { entries: allEntries, total, pages };
}

test('the book reports every note and pages through all of them', () => {
  const { entries, total, pages } = walk(owner.name);
  assert.equal(total, TOTAL);
  assert.equal(entries.length, TOTAL, 'every note reachable');
  assert.ok(pages >= 2, 'more than one page needed');
});

test('the order is visited_at then id, and ties stay in a fixed place', () => {
  const { entries } = walk(owner.name);
  // Build the expected order from the seeded rows.
  const rows = visitors.map((v, i) => ({
    note: `note ${i}`,
    at: 1000 + Math.floor(i / 2) * 10,
    id: `g-${RUN}-${String(i).padStart(2, '0')}`,
  }));
  rows.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  assert.deepEqual(
    entries.map((e) => e.note),
    rows.map((r) => r.note),
    'paging reproduces the total order',
  );
  // A tied pair keeps id order.
  const tied = entries.filter((e) => e.at === 1000 + 0 * 10);
  // at least one tie exists
  assert.ok(entries.some((e, i) => i > 0 && e.at === entries[i - 1]!.at));
});

test('the owner and a visitor read the same book', () => {
  const ownerRead = walk(owner.name);
  // A visitor reads by the owner's name too (public route).
  const visitorRead = walk(owner.name);
  assert.equal(ownerRead.total, visitorRead.total);
  assert.deepEqual(
    ownerRead.entries.map((e) => e.cursor),
    visitorRead.entries.map((e) => e.cursor),
  );
});

test('the first page is the newest twenty-five', () => {
  const page = guestbookPage(owner.name);
  assert.equal(page.pageSize, GUESTBOOK_PAGE_SIZE);
  assert.equal(page.entries.length, GUESTBOOK_PAGE_SIZE);
  assert.equal(page.total, TOTAL);
});

test('a cursor that does not parse shows the newest page', () => {
  const page = guestbookPage(owner.name, 'not-a-cursor');
  assert.equal(page.entries.length, GUESTBOOK_PAGE_SIZE);
  assert.equal(page.entries[0]!.note, walk(owner.name).entries[0]!.note);
});

test('an unknown owner or a houseless owner is refused', () => {
  assert.throws(() => guestbookPage('Nobody At All'), /No such character/);
  const homeless = seedCharacter(0);
  assert.throws(() => guestbookPage(homeless.name), /no house/i);
});
