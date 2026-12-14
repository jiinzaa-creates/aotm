/**
 * The whole market, page by page.
 *
 * The board used to stop at the sixty newest open listings, and nothing said so.
 * An older listing was reachable only by luck, and a filter that matched one
 * could report that nothing existed. The promises under test:
 *   * every open listing can be read, a page at a time, and the newest page is
 *     still the sixty rows a character state carries;
 *   * the page cursor is a created time plus a listing id, so two listings
 *     posted in the same millisecond never skip a row or appear twice at a page
 *     boundary;
 *   * the read order is the same on every call, newest first with the id as the
 *     tiebreaker;
 *   * a listing found on an older page can still be bought, and listing then
 *     cancelling an item still moves it out of the bag and back again;
 *   * a cursor that does not parse shows the newest page instead of failing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  MARKET_PAGE_SIZE,
  buyFromMarket,
  cancelListing,
  listOnMarket,
  marketCursor,
  marketPage,
  marketTotal,
  type MarketListing,
} from '../server/game/inventory.ts';
import { buildState } from '../server/game/state.ts';

const NOW = Date.UTC(2026, 11, 14, 9, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

interface Fixture {
  charId: string;
  name: string;
}

function seedCharacter(gold = 5000): Fixture {
  seq += 1;
  const userId = `u-mkt-${RUN}-${seq}`;
  const charId = `c-mkt-${RUN}-${seq}`;
  const name = `Seller${RUN}${seq}`;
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
    upgrade: 0,
    affixes: [{ stat: 'str', value: 4 }],
    minLevel: 1,
    icon: 'blade',
    desc: 'A test blade.',
  });
}

function seedItemRow(charId: string, listed: number, createdAt: number): string {
  const id = `i-mkt-${RUN}-${++seq}`;
  run(
    `INSERT INTO inventory (id, char_id, item_json, template_id, slot, qty, listed, created_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
    id,
    charId,
    itemJson(`Blade ${seq}`),
    'rusty-blade',
    1,
    listed,
    createdAt,
  );
  return id;
}

/** Posts a listing straight into the tables, so a created time can be chosen. */
function seedListing(seller: Fixture, createdAt: number, price: number): string {
  const itemRowId = seedItemRow(seller.charId, 1, createdAt);
  const id = `m-mkt-${RUN}-${++seq}`;
  run(
    "INSERT INTO market (id, seller_char_id, seller_name, item_id, price, created_at, status) VALUES (?, ?, ?, ?, ?, ?, 'open')",
    id,
    seller.charId,
    seller.name,
    itemRowId,
    price,
    createdAt,
  );
  return id;
}

/** Reads the whole board the way the panel does, until a page comes back empty. */
function readWholeBoard(): { rows: MarketListing[]; pages: number; total: number } {
  const rows: MarketListing[] = [];
  let before: string | null = null;
  let pages = 0;
  let total = 0;
  for (let guard = 0; guard < 200; guard++) {
    const page = marketPage(before);
    total = page.total;
    if (page.listings.length === 0) return { rows, pages, total };
    pages += 1;
    rows.push(...page.listings);
    before = marketCursor(page.listings[page.listings.length - 1]!);
  }
  throw new Error('the read never reached the end of the board');
}

/** Newest first, and the id decides a tie the same way on every read. */
function assertNewestFirst(rows: MarketListing[], label: string): void {
  for (let index = 1; index < rows.length; index++) {
    const newer = rows[index - 1]!;
    const older = rows[index]!;
    const ordered =
      newer.createdAt > older.createdAt || (newer.createdAt === older.createdAt && newer.id > older.id);
    assert.ok(
      ordered,
      `${label}: ${newer.id} (${newer.createdAt}) comes before ${older.id} (${older.createdAt})`,
    );
  }
}

test('every open listing can be read, even past the first page', async (t) => {
  await t.test('a board with more than one page of listings loses nothing', () => {
    const seller = seedCharacter();
    const tiedAt = NOW;
    const wanted = new Set<string>();
    // Sixty-one posted in the same millisecond, on purpose: a tie on created_at
    // is exactly where a cursor without a tiebreaker loses a row or repeats it.
    for (let index = 0; index < MARKET_PAGE_SIZE + 1; index++) {
      wanted.add(seedListing(seller, tiedAt, 100 + index));
    }
    // Four older listings, so the board needs a second page whatever the ties do.
    for (let index = 0; index < 4; index++) {
      wanted.add(seedListing(seller, tiedAt - 60_000 - index, 200 + index));
    }

    const firstPage = marketPage();
    assert.equal(firstPage.listings.length, MARKET_PAGE_SIZE, 'the newest page still carries a full page');
    assert.ok(firstPage.total >= wanted.size, 'the total counts every open listing');
    assert.ok(
      !firstPage.listings.some((listing) => wanted.has(listing.id) && listing.createdAt < tiedAt),
      'the older listings are not on the newest page',
    );

    const whole = readWholeBoard();
    assert.equal(whole.total, marketTotal(), 'the total matches a plain count');
    assert.equal(new Set(whole.rows.map((row) => row.id)).size, whole.rows.length, 'no listing is shown twice');
    assert.equal(whole.rows.length, whole.total, 'every open listing was read');
    for (const id of wanted) {
      assert.ok(whole.rows.some((row) => row.id === id), `listing ${id} is reachable`);
    }
    assertNewestFirst(whole.rows, 'whole board');
  });

  await t.test('the same read twice gives the same order', () => {
    const first = marketPage().listings.map((listing) => listing.id);
    const second = marketPage().listings.map((listing) => listing.id);
    assert.deepEqual(second, first, 'a repeat read does not shuffle the board');
  });

  await t.test('a cursor that does not parse shows the newest page', () => {
    const plain = marketPage().listings.map((listing) => listing.id);
    for (const cursor of ['', 'nonsense', 'not-a-time:abc', '123:', ':abc', '0:abc']) {
      assert.deepEqual(
        marketPage(cursor).listings.map((listing) => listing.id),
        plain,
        `cursor ${JSON.stringify(cursor)} falls back to the newest page`,
      );
    }
  });
});

test('a listing on an older page can still be bought', () => {
  const seller = seedCharacter();
  const buyer = seedCharacter(9000);
  // A day earlier than every other row this file writes, so these listings sit
  // strictly below any page one read can reach.
  const base = NOW - 86_400_000;
  const ids: string[] = [];
  for (let index = 0; index < MARKET_PAGE_SIZE + 2; index++) {
    ids.push(seedListing(seller, base + index, 50));
  }
  const oldest = ids[0]!;

  assert.ok(
    !marketPage().listings.some((listing) => listing.id === oldest),
    'the oldest listing sits past the newest page',
  );
  const reached = readWholeBoard().rows.find((listing) => listing.id === oldest);
  assert.ok(reached, 'a later page reaches it');
  assert.equal(reached.price, 50);

  const goldBefore = loadCharacterOrThrow(buyer.charId).gold;
  const bought = buyFromMarket(buyer.charId, oldest);
  assert.match(bought.message, /^Bought /);
  assert.equal(loadCharacterOrThrow(buyer.charId).gold, goldBefore - 50, 'the buyer pays the asking price');
  assert.ok(
    !readWholeBoard().rows.some((listing) => listing.id === oldest),
    'the sold listing leaves the board at once',
  );
});

test('listing and cancelling still move one item out and back', () => {
  const seller = seedCharacter();
  const itemRowId = seedItemRow(seller.charId, 0, NOW);

  const listed = listOnMarket(seller.charId, itemRowId, 250);
  assert.match(listed.message, /listed for 250 gold/);
  const open = readWholeBoard().rows.find((listing) => listing.item.inventoryId === itemRowId);
  assert.ok(open, 'the new listing is on the board');
  assert.equal(open.price, 250);

  cancelListing(seller.charId, open.id);
  assert.ok(
    !readWholeBoard().rows.some((listing) => listing.id === open.id),
    'the cancelled listing leaves the board',
  );
  const state = buildState(seller.charId);
  const back = state.inventory.items.find((item) => item.inventoryId === itemRowId);
  assert.ok(back, 'the item is back in the bag');
  assert.equal(back.equipped, false, 'and it is not equipped');
});

test('a character state carries the size of the whole board', () => {
  const seller = seedCharacter();
  for (let index = 0; index < 3; index++) seedListing(seller, NOW + index, 75 + index);
  const state = buildState(seller.charId);
  assert.equal(state.market.total, marketTotal(), 'the state carries the open count');
  assert.ok(state.market.total >= 3);
  assert.deepEqual(
    state.market.listings.map((listing) => listing.id),
    marketPage().listings.map((listing) => listing.id),
    'the state carries the newest page',
  );
});
