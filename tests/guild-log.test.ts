/**
 * The guild vault ledger, one page at a time.
 *
 * The guild view carries the newest twelve movements. These tests prove what the
 * Vault history panel now promises: a movement older than the newest twelve is
 * still reachable with the cursor the last row prints, the count covers the whole
 * ledger, the order is fixed when two movements share a millisecond, a member
 * without bank permissions reads the same history as before, an outsider reads
 * nothing, and deposits, spends and the refusals behave exactly as they did.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  GUILD_LOG_PAGE_SIZE,
  depositGoldToGuild,
  guildBankLogCursor,
  guildBankLogPage,
  guildForChar,
  withdrawItemFromGuild,
} from '../server/game/guild.ts';
import { routes } from '../server/routes.ts';

const BASE = Date.now() - 600_000;
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

/* ------------------------------------------------------------------ seed -- */

function seedCharacter(): { id: string; name: string } {
  seq += 1;
  const user = `u-guildlog-${RUN}-${seq}`;
  const id = `c-guildlog-${RUN}-${seq}`;
  const name = `Ledger ${RUN} ${seq}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user,
    name,
    name.toLowerCase(),
    'scrypt$test',
    BASE,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 40, 40, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    id,
    user,
    name,
    name.toLowerCase(),
    BASE,
    BASE,
  );
  return { id, name };
}

/** A guild with the leader on the roster and, optionally, one other member. */
function seedGuild(extra?: { rank: 'officer' | 'member' | 'recruit' }): {
  guildId: string;
  leader: { id: string; name: string };
  other: { id: string; name: string } | null;
} {
  seq += 1;
  const leader = seedCharacter();
  const guildId = `g-guildlog-${RUN}-${seq}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    guildId,
    `Ledger guild ${RUN} ${seq}`,
    `ledger guild ${RUN} ${seq}`.toLowerCase(),
    `L${seq}${RUN.slice(0, 2)}`,
    `l${seq}${RUN.slice(0, 2)}`.toLowerCase(),
    leader.id,
    BASE,
    BASE,
  );
  run("INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)", guildId, leader.id, BASE);
  let other: { id: string; name: string } | null = null;
  if (extra) {
    other = seedCharacter();
    run(
      'INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, ?, ?)',
      guildId,
      other.id,
      extra.rank,
      BASE,
    );
  }
  return { guildId, leader, other };
}

function addLog(guildId: string, at: number, charName = 'Old Member'): string {
  const id = randomUUID();
  run(
    'INSERT INTO guild_bank_log (id, guild_id, char_id, char_name, action, detail, amount, at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?)',
    id,
    guildId,
    charName,
    'gold_deposit',
    'Banked 5 gold',
    5,
    at,
  );
  return id;
}

/** The whole ledger, walked exactly as the panel walks it. */
function readWholeLog(charId: string): { ids: string[]; at: number[]; pages: number; total: number } {
  const char = loadCharacterOrThrow(charId);
  let page = guildBankLogPage(char);
  const ids = page.entries.map((entry) => entry.id);
  const at = page.entries.map((entry) => entry.at);
  const total = page.total;
  let pages = 1;
  let guard = 0;
  while (page.entries.length === GUILD_LOG_PAGE_SIZE && guard < 10) {
    guard += 1;
    page = guildBankLogPage(char, guildBankLogCursor(page.entries[page.entries.length - 1]!));
    ids.push(...page.entries.map((entry) => entry.id));
    at.push(...page.entries.map((entry) => entry.at));
    pages += 1;
  }
  return { ids, at, pages, total };
}

/* ----------------------------------------------------------------- tests -- */

test('the guild ledger read is a page, and it is never cached', () => {
  const route = routes.find((entry) => entry.method === 'GET' && entry.path === '/api/guild/log');
  assert.ok(route, 'GET /api/guild/log is registered');
  assert.equal(route!.cacheControl, 'no-store', 'a page read is never cached');
  assert.equal(GUILD_LOG_PAGE_SIZE, 12, 'the page size is the twelve the view already carried');
});

test('thirty-one movements are all reachable, in one fixed order', () => {
  const { guildId, leader } = seedGuild();
  for (let index = 0; index < 31; index += 1) {
    // Three movements share each millisecond, so a page boundary falls inside a tie.
    addLog(guildId, BASE - Math.floor(index / 3) * 1000, `Mover ${index}`);
  }

  const view = guildForChar(leader.id)!;
  assert.equal(view.log.length, GUILD_LOG_PAGE_SIZE, 'the view carries the newest page');
  assert.equal(view.logTotal, 31, 'and says how many movements the guild has logged');
  assert.equal(view.logPageSize, GUILD_LOG_PAGE_SIZE);

  const whole = readWholeLog(leader.id);
  assert.equal(whole.pages, 3, 'three pages hold the ledger');
  assert.equal(whole.ids.length, 31, 'every movement arrived once');
  assert.equal(new Set(whole.ids).size, 31, 'no movement appears on two pages');
  assert.equal(whole.total, 31, 'the count covers the whole ledger, not just the page');
  for (let index = 1; index < whole.at.length; index += 1) {
    assert.ok(
      whole.at[index - 1]! > whole.at[index]! ||
        (whole.at[index - 1]! === whole.at[index]! && whole.ids[index - 1]! > whole.ids[index]!),
      `order is at DESC, id DESC at ${index}`,
    );
  }

  // A repeat walk gives the same ids, so paging is stable for a second reader.
  assert.deepEqual(readWholeLog(leader.id).ids, whole.ids, 'a second walk gives the same order');
});

test('a cursor that does not parse shows the newest page instead of failing', () => {
  const { guildId, leader } = seedGuild();
  addLog(guildId, BASE - 2000);
  addLog(guildId, BASE - 1000);
  const newest = guildBankLogPage(loadCharacterOrThrow(leader.id)).entries.map((entry) => entry.id);
  for (const bad of ['not-a-cursor', ':', 'soon:', ':abc', `${BASE}:`]) {
    const page = guildBankLogPage(loadCharacterOrThrow(leader.id), bad);
    assert.deepEqual(
      page.entries.map((entry) => entry.id),
      newest,
      `"${bad}" falls back to the newest page`,
    );
  }
});

test('the ledger stays inside the guild, and a recruit reads what a member reads', () => {
  const mine = seedGuild({ rank: 'recruit' });
  const theirs = seedGuild({ rank: 'member' });
  for (let index = 0; index < 14; index += 1) addLog(mine.guildId, BASE - index * 1000);
  const theirIds = [addLog(theirs.guildId, BASE - 5000)];

  // A recruit has no bank permission, but the history was already open to every
  // member of the guild, so paging adds no visibility and removes none.
  const recruit = guildForChar(mine.other!.id)!;
  assert.equal(recruit.rank, 'recruit');
  assert.equal(recruit.permissions.includes('bank_withdraw'), false, 'a recruit still cannot withdraw');
  assert.equal(recruit.log.length, GUILD_LOG_PAGE_SIZE);
  assert.equal(recruit.logTotal, 14);
  assert.equal(readWholeLog(mine.other!.id).ids.length, 14, 'a recruit can read the whole ledger');

  // Another guild's movement is never reachable from this one.
  const outsider = guildBankLogPage(loadCharacterOrThrow(theirs.other!.id));
  assert.deepEqual(outsider.entries.map((entry) => entry.id), theirIds, 'each guild reads its own ledger');
  assert.equal(outsider.total, 1, 'and counts only its own movements');

  // A character in no guild has no ledger at all, exactly as before.
  const loner = seedCharacter();
  assert.equal(guildForChar(loner.id), null);
  assert.throws(
    () => guildBankLogPage(loadCharacterOrThrow(loner.id)),
    (err: Error & { code?: string }) => err.code === 'no_guild',
    'a character outside a guild gets no ledger',
  );
});

test('deposits and spends still append to the ledger, and a recruit still cannot withdraw', () => {
  const { guildId, leader, other } = seedGuild({ rank: 'recruit' });

  run('UPDATE characters SET gold = 100 WHERE id = ?', leader.id);
  const before = guildForChar(leader.id)!;
  assert.equal(before.logTotal, 0, 'a new guild has an empty ledger');

  const afterDeposit = depositGoldToGuild(loadCharacterOrThrow(leader.id), 40);
  assert.equal(afterDeposit.treasury, 40, 'the gold reached the treasury');
  assert.equal(afterDeposit.logTotal, 1, 'the deposit is one movement');
  assert.equal(afterDeposit.log[0]?.action, 'gold_deposit', 'and it leads the ledger');
  assert.equal(afterDeposit.log[0]?.amount, 40);

  // A refusal writes no movement and answers as before.
  assert.throws(
    () => depositGoldToGuild(loadCharacterOrThrow(leader.id), 10_000),
    (err: Error & { code?: string }) => err.code === 'insufficient_gold',
    'gold still comes from the character',
  );
  assert.equal(guildForChar(leader.id)!.logTotal, 1, 'a refused deposit logs nothing');

  assert.throws(
    () => withdrawItemFromGuild(loadCharacterOrThrow(other!.id), randomUUID()),
    (err: Error & { code?: string }) => err.code === 'not_allowed',
    'a recruit still cannot withdraw',
  );
  assert.equal(guildForChar(leader.id)!.logTotal, 1, 'and that refusal logs nothing either');
  assert.ok(guildId);
});
