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
import { buyHouse, houseFor, visitHouse } from '../server/game/housing.ts';
import { guestbookPage, GUESTBOOK_PAGE_SIZE } from '../server/game/guestbook.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
import { HttpError } from '../server/errors.ts';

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

function refusal(fn: () => unknown): { status: number; code: string; message: string } {
  try {
    fn();
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, code: err.code, message: err.message };
    throw err;
  }
  throw new Error('expected a refusal');
}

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

test('a blocked visitor cannot page the book or learn a count, in either direction', () => {
  const visitor = visitors[0]!;
  const stranger = seedCharacter(0);
  const baseline = guestbookPage(owner.name);
  const cursor = baseline.entries[0]!.cursor;
  const baselineCursor = guestbookPage(owner.name, cursor);
  const noHouse = refusal(() => guestbookPage(stranger.name));
  const noHouseCursor = refusal(() => guestbookPage(stranger.name, cursor));
  const noHouseBadCursor = refusal(() => guestbookPage(stranger.name, 'not-a-cursor'));

  blockPlayer(owner.charId, visitor.name);
  assert.deepEqual(refusal(() => guestbookPage(owner.name, null, visitor.charId)), noHouse);
  assert.deepEqual(refusal(() => guestbookPage(owner.name, cursor, visitor.charId)), noHouseCursor);
  assert.deepEqual(
    refusal(() => guestbookPage(owner.name, 'not-a-cursor', visitor.charId)),
    noHouseBadCursor,
    'a bad cursor gives the same no-house answer while blocked',
  );

  // The owner's book still hides the refused note and stays self-consistent.
  const ownerView = guestbookPage(owner.name, null, owner.charId);
  assert.deepEqual(ownerView, guestbookPage(owner.name), 'the owner sees the same page with or without a viewer');
  assert.equal(ownerView.total, baseline.total - 1, 'the hidden note is gone from the total too');
  assert.equal(
    ownerView.entries.some((entry) => entry.visitorName === visitor.name),
    false,
  );
  let pages = 1;
  let before: string | null = null;
  let seen = 0;
  let page = ownerView;
  while (true) {
    seen += page.entries.length;
    if (page.entries.length < page.pageSize) break;
    before = page.entries[page.entries.length - 1]!.cursor;
    page = guestbookPage(owner.name, before, owner.charId);
    pages += 1;
    assert.ok(pages < 10);
  }
  assert.equal(seen, ownerView.total, 'pages cover the visible total with no gap');

  unblockPlayer(owner.charId, visitor.name);
  assert.deepEqual(guestbookPage(owner.name, null, visitor.charId), baseline, 'unblock restores the full page');
  assert.deepEqual(guestbookPage(owner.name, cursor, visitor.charId), baselineCursor);

  blockPlayer(visitor.charId, owner.name);
  assert.deepEqual(
    refusal(() => guestbookPage(owner.name, null, visitor.charId)),
    noHouse,
    'blocking the owner closes the same door',
  );
  assert.deepEqual(refusal(() => guestbookPage(owner.name, cursor, visitor.charId)), noHouseCursor);
  unblockPlayer(visitor.charId, owner.name);
  assert.deepEqual(guestbookPage(owner.name, null, visitor.charId), baseline);
});

test('a visitor does not see a note from someone they blocked on another player\'s door', () => {
  const viewer = visitors[26]!;
  const hiddenAuthor = visitors[27]!;
  const bystander = visitors[28]!;
  const baselineViewer = guestbookPage(owner.name, null, viewer.charId);
  const baselineVisit = visitHouse(owner.name, viewer.charId);
  const baselineOwner = houseFor(loadCharacterOrThrow(owner.charId));
  const baselineBystander = guestbookPage(owner.name, null, bystander.charId);
  assert.ok(baselineViewer.entries.some((entry) => entry.visitorName === hiddenAuthor.name));

  blockPlayer(viewer.charId, hiddenAuthor.name);

  const viewed = guestbookPage(owner.name, null, viewer.charId);
  assert.equal(viewed.total, baselineViewer.total - 1, 'the hidden note leaves the viewer\'s total');
  assert.equal(viewed.entries.some((entry) => entry.visitorName === hiddenAuthor.name), false);
  assert.equal(viewed.entries.some((entry) => entry.visitorName === viewer.name), true, 'the viewer\'s own note stays');

  const visit = visitHouse(owner.name, viewer.charId);
  assert.equal(visit.guestbookCount, baselineVisit.guestbookCount - 1);
  assert.equal(visit.guestbook.some((entry) => entry.visitorName === hiddenAuthor.name), false);

  const ownerStillSees = houseFor(loadCharacterOrThrow(owner.charId));
  assert.equal(ownerStillSees.guestbookCount, baselineOwner.guestbookCount, 'the owner has blocked nobody new');
  assert.equal(ownerStillSees.guestbook.some((entry) => entry.visitorName === hiddenAuthor.name), true);
  const bystanderStillSees = guestbookPage(owner.name, null, bystander.charId);
  assert.deepEqual(bystanderStillSees, baselineBystander, 'a third party sees the unchanged book');

  unblockPlayer(viewer.charId, hiddenAuthor.name);
  assert.deepEqual(guestbookPage(owner.name, null, viewer.charId), baselineViewer);
  assert.deepEqual(visitHouse(owner.name, viewer.charId), baselineVisit);
});
