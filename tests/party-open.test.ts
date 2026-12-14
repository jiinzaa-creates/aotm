/**
 * The whole open-party listing, one page at a time.
 *
 * The finder carries the newest twenty open parties in the caller's world. These
 * tests prove what the Party panel now promises: a party formed before the
 * newest twenty is still reachable with the cursor the last row prints, the
 * order is fixed when two parties are formed in the same millisecond, full and
 * closed parties stay out of the list and out of its count, an old party still
 * takes a joiner, and the answers for a grouped caller are unchanged.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { uid } from '../server/core.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  OPEN_PARTY_PAGE_SIZE,
  createParty,
  joinParty,
  openParties,
  openPartyCursor,
  openPartyPage,
} from '../server/game/party.ts';
import { routes } from '../server/routes.ts';

// A little in the past, so the rows are ordinary history, not a clock edge.
const BASE = Date.now() - 600_000;
const RUN = Math.random().toString(36).slice(2, 8);
// Each test gets its own world, so the world-wide count and the listing hold
// only that test's rows: every other test file in the run shares the database
// and forms parties too, and so do the earlier tests in this file.
let WORLD = '';
let LOCATION = '';
let seq = 0;

function useWorld(label: string): void {
  WORLD = `partypage-${RUN}-${label}`;
  LOCATION = `${WORLD}.plaza`;
}

function seed(): { id: string; name: string } {
  seq += 1;
  const user = `u-partypage-${RUN}-${seq}`;
  const id = `c-partypage-${RUN}-${seq}`;
  const name = `Walker ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name.toLowerCase(),
    name.toLowerCase(),
    'scrypt$test',
    BASE,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, ?, ?, 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    WORLD,
    LOCATION,
    BASE,
    BASE,
  );
  return { id, name };
}

/** A party with one member (its leader), so it has every slot free. */
function openParty(options: { created: number; status?: 'open' | 'closed'; maxSize?: number }): {
  id: string;
  leaderId: string;
} {
  const leader = seed();
  const id = uid();
  run(
    `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'need_greed', ?, ?, ?)`,
    id,
    leader.id,
    WORLD,
    LOCATION,
    options.maxSize ?? 4,
    options.status ?? 'open',
    options.created,
    options.created,
  );
  run('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)', id, leader.id, options.created);
  return { id, leaderId: leader.id };
}

/** Oldest-to-newest ids in the order the pages gave them. */
function readWholeListing(charId: string): { ids: string[]; created: number[]; pages: number; total: number } {
  const char = loadCharacterOrThrow(charId);
  let page = openPartyPage(char);
  const ids = page.parties.map((entry) => entry.id);
  const created = page.parties.map((entry) => entry.createdAt);
  const total = page.total;
  let pages = 1;
  let guard = 0;
  while (page.parties.length === OPEN_PARTY_PAGE_SIZE && guard < 10) {
    guard += 1;
    page = openPartyPage(char, openPartyCursor(page.parties[page.parties.length - 1]!));
    ids.push(...page.parties.map((entry) => entry.id));
    created.push(...page.parties.map((entry) => entry.createdAt));
    pages += 1;
  }
  return { ids, created, pages, total };
}

test('the open-party read is a page of the whole listing', () => {
  useWorld('route');
  const route = routes.find((entry) => entry.method === 'GET' && entry.path === '/api/party/open');
  assert.ok(route, 'GET /api/party/open is registered');
  assert.equal(route!.cacheControl, 'no-store', 'a page read is never cached');
  assert.equal(OPEN_PARTY_PAGE_SIZE, 20, 'the page size is the twenty the panel promises');
});

test('forty-three open parties are all reachable, in one fixed order', () => {
  useWorld('reach');
  const caller = seed();
  for (let index = 0; index < 43; index += 1) {
    // Three parties share each millisecond, so a page boundary falls inside a tie.
    openParty({ created: BASE - Math.floor(index / 3) * 1000 });
  }

  const first = openPartyPage(loadCharacterOrThrow(caller.id));
  assert.equal(first.parties.length, OPEN_PARTY_PAGE_SIZE, 'the first read carries one page');
  assert.equal(first.pageSize, OPEN_PARTY_PAGE_SIZE);
  assert.equal(first.total, 43, 'the read says how many parties the world has open');

  const whole = readWholeListing(caller.id);
  assert.equal(whole.pages, 3, 'three pages hold the listing');
  assert.equal(whole.ids.length, 43, 'every open party arrived once');
  assert.equal(new Set(whole.ids).size, 43, 'no party appears on two pages');
  for (let index = 1; index < whole.created.length; index += 1) {
    assert.ok(
      whole.created[index - 1]! > whole.created[index]! ||
        (whole.created[index - 1]! === whole.created[index]! && whole.ids[index - 1]! > whole.ids[index]!),
      `order is created_at DESC, id DESC at ${index}`,
    );
  }

  // A repeat walk gives the same ids, so paging is stable for a second reader.
  const repeat: string[] = [];
  let page = openPartyPage(loadCharacterOrThrow(caller.id));
  repeat.push(...page.parties.map((entry) => entry.id));
  page = openPartyPage(loadCharacterOrThrow(caller.id), openPartyCursor(page.parties[page.parties.length - 1]!));
  repeat.push(...page.parties.map((entry) => entry.id));
  page = openPartyPage(loadCharacterOrThrow(caller.id), openPartyCursor(page.parties[page.parties.length - 1]!));
  repeat.push(...page.parties.map((entry) => entry.id));
  assert.deepEqual(repeat, whole.ids, 'a second walk gives the same order');
});

test('a cursor that does not parse shows the newest page instead of failing', () => {
  useWorld('cursor');
  const caller = seed();
  openParty({ created: BASE - 2000 });
  openParty({ created: BASE - 1000 });
  const newest = openPartyPage(loadCharacterOrThrow(caller.id)).parties.map((entry) => entry.id);
  for (const bad of ['not-a-cursor', ':', 'soon:', ':abc', `${BASE}:`]) {
    const page = openPartyPage(loadCharacterOrThrow(caller.id), bad);
    assert.deepEqual(
      page.parties.map((entry) => entry.id),
      newest,
      `"${bad}" falls back to the newest page`,
    );
  }
});

test('full and closed parties stay out of the list and out of its count', () => {
  useWorld('closed');
  const caller = seed();
  for (let index = 0; index < 22; index += 1) openParty({ created: BASE - index * 1000 });

  // A full party: two slots, two members.
  const full = openParty({ created: BASE - 500, maxSize: 2 });
  const second = seed();
  run(
    'INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)',
    full.id,
    second.id,
    BASE - 400,
  );
  // A closed party with every slot free.
  const closed = openParty({ created: BASE - 400, status: 'closed' });

  const page = openPartyPage(loadCharacterOrThrow(caller.id));
  assert.equal(page.parties.length, OPEN_PARTY_PAGE_SIZE);
  assert.equal(page.total, 22, 'only joinable parties are counted');
  assert.equal(
    page.parties.some((row) => row.id === full.id || row.id === closed.id),
    false,
    'no id is handed out for a party the caller cannot join',
  );
  assert.equal(openParties(loadCharacterOrThrow(caller.id)).length, OPEN_PARTY_PAGE_SIZE, 'the newest page is unchanged');

  // The direct answers did not change.
  const third = seed();
  assert.throws(
    () => joinParty(loadCharacterOrThrow(third.id), full.id),
    (err: Error & { code?: string }) => err.code === 'party_full',
    'joining a full party is still refused',
  );
  const fourth = seed();
  assert.throws(
    () => joinParty(loadCharacterOrThrow(fourth.id), closed.id),
    (err: Error & { code?: string }) => err.code === 'party_closed',
    'joining a closed party is still refused',
  );
});

test('a grouped caller is still offered nothing', () => {
  useWorld('grouped');
  const caller = seed();
  const other = seed();
  for (let index = 0; index < 3; index += 1) openParty({ created: BASE - index * 1000 });
  createParty(loadCharacterOrThrow(caller.id), { maxSize: 4 });

  const page = openPartyPage(loadCharacterOrThrow(caller.id));
  assert.deepEqual(page.parties, [], 'a grouped character is offered nothing to join');
  assert.equal(page.total, 0, 'and the count says the same');
  assert.ok(other.id, 'the other character exists as a plain solo caller');
});

test('an older party on the last page can still be joined, and then leaves the list', () => {
  useWorld('older');
  const caller = seed();
  const older: string[] = [];
  for (let index = 0; index < 42; index += 1) {
    const party = openParty({ created: BASE - index * 1000, maxSize: 2 });
    older.push(party.id);
  }
  const oldest = older[older.length - 1]!;

  const page = openPartyPage(loadCharacterOrThrow(caller.id));
  assert.equal(
    page.parties.some((row) => row.id === oldest),
    false,
    'the oldest party is not on the first page',
  );

  // Walk to it exactly as the panel does, one page at a time.
  let cursor = openPartyCursor(page.parties[page.parties.length - 1]!);
  let found = false;
  for (let index = 0; index < 10 && !found; index += 1) {
    const next = openPartyPage(loadCharacterOrThrow(caller.id), cursor);
    found = next.parties.some((row) => row.id === oldest);
    if (next.parties.length < OPEN_PARTY_PAGE_SIZE) break;
    cursor = openPartyCursor(next.parties[next.parties.length - 1]!);
  }
  assert.equal(found, true, 'the oldest party is reachable from a later page');

  const joined = joinParty(loadCharacterOrThrow(caller.id), oldest);
  assert.equal(joined.members.length, 2, 'joining an old party still works');
  assert.equal(joined.maxSize, 2);

  // That party is now full, so it leaves the listing and the count drops.
  const after = openPartyPage(loadCharacterOrThrow(seed().id));
  assert.equal(
    after.parties.some((row) => row.id === oldest),
    false,
    'a party that filled up is no longer listed',
  );
  assert.equal(after.total, 41, 'and the count no longer includes it');
});

test('forming a party still puts it first in the list', () => {
  useWorld('create');
  const caller = seed();
  for (let index = 0; index < 3; index += 1) openParty({ created: BASE - (index + 1) * 1000 });
  const party = createParty(loadCharacterOrThrow(caller.id), { maxSize: 3 });
  const page = openPartyPage(loadCharacterOrThrow(seed().id));
  assert.equal(page.parties[0]?.id, party.id, 'the newest party leads the listing');
  assert.equal(page.total, 4, 'and it counts toward the total');
});
