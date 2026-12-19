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
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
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

function addLog(
  guildId: string,
  at: number,
  charName = 'Old Member',
  charId: string | null = null,
): string {
  const id = randomUUID();
  run(
    'INSERT INTO guild_bank_log (id, guild_id, char_id, char_name, action, detail, amount, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    guildId,
    charId,
    charName,
    'gold_deposit',
    'Banked 5 gold',
    5,
    at,
  );
  return id;
}

/** The whole ledger, walked exactly as the panel walks it. */
function readWholeLog(charId: string): { ids: string[]; seq: number[]; at: number[]; pages: number; total: number } {
  const char = loadCharacterOrThrow(charId);
  let page = guildBankLogPage(char);
  const ids = page.entries.map((entry) => entry.id);
  const seq = page.entries.map((entry) => entry.seq);
  const at = page.entries.map((entry) => entry.at);
  const total = page.total;
  let pages = 1;
  let guard = 0;
  while (page.entries.length === GUILD_LOG_PAGE_SIZE && guard < 10) {
    guard += 1;
    page = guildBankLogPage(char, guildBankLogCursor(page.entries[page.entries.length - 1]!));
    ids.push(...page.entries.map((entry) => entry.id));
    seq.push(...page.entries.map((entry) => entry.seq));
    at.push(...page.entries.map((entry) => entry.at));
    pages += 1;
  }
  return { ids, seq, at, pages, total };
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
  for (let index = 1; index < whole.seq.length; index += 1) {
    assert.ok(
      whole.seq[index - 1]! > whole.seq[index]!,
      `order is seq DESC at ${index}`,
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

test('a blocked pair cannot read or derive each other\'s ledger movements, in either direction', () => {
  const { guildId, leader, other } = seedGuild({ rank: 'member' });
  const third = seedCharacter();
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
    guildId,
    third.id,
    BASE,
  );

  const byActor: Record<string, string[]> = { leader: [], other: [], third: [] };
  const actors = [
    { key: 'leader', id: leader.id, name: leader.name },
    { key: 'other', id: other!.id, name: other!.name },
    { key: 'third', id: third.id, name: third.name },
  ];
  const logAt = BASE;
  for (let index = 0; index < 30; index += 1) {
    const actor = actors[index % actors.length]!;
    byActor[actor.key]!.push(addLog(guildId, logAt - index * 1000, actor.name, actor.id));
  }

  const beforeLeader = guildForChar(leader.id)!;
  const beforeOther = guildForChar(other!.id)!;
  const beforeThird = guildForChar(third.id)!;
  const wholeBeforeLeader = readWholeLog(leader.id);
  const wholeBeforeOther = readWholeLog(other!.id);
  const wholeBeforeThird = readWholeLog(third.id);
  assert.equal(wholeBeforeLeader.ids.length, 30);
  assert.equal(wholeBeforeOther.ids.length, 30);
  assert.equal(wholeBeforeThird.ids.length, 30);

  blockPlayer(leader.id, other!.name);

  const hiddenFromLeader = new Set(byActor.other);
  const hiddenFromOther = new Set(byActor.leader);
  const expectedForLeader = wholeBeforeLeader.ids.filter((id) => !hiddenFromLeader.has(id));
  const expectedForOther = wholeBeforeOther.ids.filter((id) => !hiddenFromOther.has(id));

  // Both directions in the guild view and its count.
  const leaderView = guildForChar(leader.id)!;
  assert.equal(leaderView.logTotal, 20, 'the count leaves out the blocked member\'s movements');
  assert.equal(leaderView.log.length, GUILD_LOG_PAGE_SIZE, 'the newest page still fills with visible rows');
  assert.ok(leaderView.log.every((entry) => !hiddenFromLeader.has(entry.id)));
  assert.ok(leaderView.log.every((entry) => entry.charName !== other!.name));
  assert.ok(byActor.leader.every((id) => expectedForLeader.includes(id)), 'the viewer\'s own movements stay');

  const otherView = guildForChar(other!.id)!;
  assert.equal(otherView.logTotal, 20, 'the other side also loses the blocked member\'s movements');
  assert.equal(otherView.log.length, GUILD_LOG_PAGE_SIZE);
  assert.ok(otherView.log.every((entry) => !hiddenFromOther.has(entry.id)));
  assert.ok(otherView.log.every((entry) => entry.charName !== leader.name));
  assert.ok(byActor.other.every((id) => expectedForOther.includes(id)), 'their own movements stay');

  // The paged ledger skips hidden rows, fills pages, and its total matches the walk.
  const leaderWhole = readWholeLog(leader.id);
  assert.deepEqual(leaderWhole.ids, expectedForLeader, 'the paged ledger leaves out only the hidden rows');
  assert.equal(leaderWhole.total, 20);
  assert.equal(leaderWhole.pages, 2, 'twenty visible rows take two full pages, with no gap');
  const otherWhole = readWholeLog(other!.id);
  assert.deepEqual(otherWhole.ids, expectedForOther);
  assert.equal(otherWhole.total, 20);
  assert.equal(otherWhole.pages, 2);

  const leaderFirst = guildBankLogPage(loadCharacterOrThrow(leader.id));
  assert.equal(leaderFirst.entries.length, GUILD_LOG_PAGE_SIZE);
  const leaderSecond = guildBankLogPage(
    loadCharacterOrThrow(leader.id),
    guildBankLogCursor(leaderFirst.entries[leaderFirst.entries.length - 1]!),
  );
  assert.equal(leaderSecond.entries.length, 8);
  assert.equal(leaderSecond.total, 20);
  assert.equal(guildBankLogPage(loadCharacterOrThrow(leader.id), guildBankLogCursor(leaderSecond.entries[7]!)).entries.length, 0);

  // A third party sees exactly the same ledger as before the block.
  const thirdAfter = guildForChar(third.id)!;
  assert.deepEqual(thirdAfter.log, beforeThird.log, 'an unblocked member\'s newest page is unchanged');
  assert.equal(thirdAfter.logTotal, beforeThird.logTotal, 'and so is their count');
  const thirdWholeAfter = readWholeLog(third.id);
  assert.deepEqual(thirdWholeAfter.ids, wholeBeforeThird.ids, 'and their paged ledger is unchanged');
  assert.equal(thirdWholeAfter.total, 30);

  // No blank-name placeholders or changed field sets expose a hidden row.
  const entryKeysBefore = Object.keys(beforeLeader.log[0]!).sort();
  assert.deepEqual(Object.keys(leaderView).sort(), Object.keys(beforeLeader).sort());
  assert.deepEqual(Object.keys(leaderFirst).sort(), ['entries', 'pageSize', 'total']);
  assert.ok(leaderWhole.ids.every((id) => !hiddenFromLeader.has(id)));
  for (const entry of leaderFirst.entries) {
    assert.deepEqual(Object.keys(entry).sort(), entryKeysBefore, 'every visible row keeps the ordinary shape');
  }

  // Lifting the block restores the ordinary ledger on both sides.
  unblockPlayer(leader.id, other!.name);
  const restoredLeader = guildForChar(leader.id)!;
  const restoredOther = guildForChar(other!.id)!;
  assert.deepEqual(restoredLeader.log, beforeLeader.log);
  assert.equal(restoredLeader.logTotal, 30);
  assert.deepEqual(readWholeLog(leader.id).ids, wholeBeforeLeader.ids);
  assert.deepEqual(restoredOther.log, beforeOther.log);
  assert.equal(restoredOther.logTotal, 30);
  assert.deepEqual(readWholeLog(other!.id).ids, wholeBeforeOther.ids);
});

test('a blocked ledger matches the response shape of a guild that never had the actor', () => {
  const { guildId, leader, other } = seedGuild({ rank: 'member' });
  addLog(guildId, BASE - 2000, leader.name, leader.id);
  addLog(guildId, BASE - 1000, leader.name, leader.id);
  blockPlayer(leader.id, other!.name);

  const control = seedGuild();
  addLog(control.guildId, BASE - 2000, control.leader.name, control.leader.id);
  addLog(control.guildId, BASE - 1000, control.leader.name, control.leader.id);

  const blockedPage = guildBankLogPage(loadCharacterOrThrow(leader.id));
  const controlPage = guildBankLogPage(loadCharacterOrThrow(control.leader.id));
  assert.equal(blockedPage.total, controlPage.total);
  assert.equal(blockedPage.entries.length, controlPage.entries.length);
  assert.deepEqual(Object.keys(blockedPage).sort(), Object.keys(controlPage).sort());
  assert.deepEqual(
    Object.keys(blockedPage.entries[0]!).sort(),
    Object.keys(controlPage.entries[0]!).sort(),
    'a hidden row leaves no extra field or placeholder behind',
  );
  assert.equal(blockedPage.entries.some((entry) => entry.charName === other!.name), false);
});

test('a renamed or departed blocked actor stays hidden by id, not by snapshot name', () => {
  const { guildId, leader, other } = seedGuild({ rank: 'member' });
  const third = seedCharacter();
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
    guildId,
    third.id,
    BASE,
  );
  const otherId = addLog(guildId, BASE - 2000, other!.name, other!.id);
  const leaderId = addLog(guildId, BASE - 1000, leader.name, leader.id);

  blockPlayer(leader.id, other!.name);
  run(
    'UPDATE characters SET name = ?, name_lower = ? WHERE id = ?',
    'Changed Name',
    'changed name',
    other!.id,
  );
  run('DELETE FROM guild_members WHERE guild_id = ? AND char_id = ?', guildId, other!.id);

  const leaderView = guildForChar(leader.id)!;
  assert.deepEqual(leaderView.log.map((entry) => entry.id), [leaderId], 'the old snapshot name stays hidden');
  assert.equal(leaderView.logTotal, 1);
  assert.deepEqual(readWholeLog(leader.id).ids, [leaderId]);

  const thirdView = guildForChar(third.id)!;
  assert.ok(thirdView.log.some((entry) => entry.id === otherId && entry.charName === other!.name));
  assert.equal(thirdView.logTotal, 2, 'a third party still reads the snapshot name');

  unblockPlayer(leader.id, 'Changed Name');
  const restored = guildForChar(leader.id)!;
  assert.equal(restored.logTotal, 2);
  assert.ok(restored.log.some((entry) => entry.id === otherId && entry.charName === other!.name));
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
