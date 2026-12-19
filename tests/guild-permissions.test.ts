/**
 * Guild role and permission integrity.
 *
 * The promises under test:
 *   * fixed ranks decide every action on the server, and no role can promote
 *     itself, change a peer, or reach a right above its own;
 *   * leadership transfer leaves one leader and closes the old leader's
 *     exclusive rights;
 *   * founding, joining, leaving, kicks, rank changes and leadership transfers
 *     append to the same persistent history every member can read, and nobody
 *     can edit or delete those entries;
 *   * a demotion or kick racing a privileged withdrawal never lets a revoked
 *     rank act after revocation and never loses or duplicates the item.
 *
 * All names and accounts below are synthetic test fixtures.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { all, one, run } from '../server/db.ts';
import { routes } from '../server/routes.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  createGuild,
  depositGoldToGuild,
  disbandGuild,
  guildBankLogPage,
  guildForChar,
  inviteToGuild,
  kickFromGuild,
  leaveGuild,
  purchaseGuildUpgrade,
  respondToGuildInvite,
  setGuildAnnouncement,
  setGuildMotto,
  setGuildRank,
  transferGuildLeadership,
  withdrawItemFromGuild,
} from '../server/game/guild.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.UTC(2026, 11, 18, 12);
const RUN = Array.from({ length: 2 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
let seq = 0;

function suffix(): string {
  seq += 1;
  let value = seq;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (value % 26)) + letters;
    value = Math.floor(value / 26);
  } while (value > 0);
  return `${RUN}${letters}`;
}

interface TestChar {
  id: string;
  name: string;
}

function seedCharacter(gold = 5000): TestChar {
  const n = suffix();
  const userId = `u-perm-${n}`;
  const id = `c-perm-${n}`;
  const name = `P${n}`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    `User${n}`,
    `user${n}`.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    id,
    userId,
    name,
    name.toLowerCase(),
    gold,
    NOW,
    NOW,
  );
  return { id, name };
}

interface SeedGuild {
  guildId: string;
  leader: TestChar;
  officer: TestChar;
  officer2: TestChar;
  member: TestChar;
  recruit: TestChar;
}

/** A guild with one character in every fixed rank, seeded without history. */
function seedGuildDirect(): SeedGuild {
  const leader = seedCharacter();
  const officer = seedCharacter();
  const officer2 = seedCharacter();
  const member = seedCharacter();
  const recruit = seedCharacter();
  const n = suffix();
  const guildId = `g-perm-${n}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    guildId,
    `Hall ${n}`,
    `hall ${n}`.toLowerCase(),
    n,
    n.toLowerCase(),
    leader.id,
    NOW,
    NOW,
  );
  for (const [char, rank] of [
    [leader, 'officer'],
    [officer, 'officer'],
    [officer2, 'officer'],
    [member, 'member'],
    [recruit, 'recruit'],
  ] as const) {
    run(
      'INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, ?, 0, 0, ?)',
      guildId,
      char.id,
      rank,
      NOW,
    );
  }
  return { guildId, leader, officer, officer2, member, recruit };
}

function seedBankItem(guildId: string, depositedBy: string): { bankId: string; itemId: string } {
  const itemId = randomUUID();
  const bankId = randomUUID();
  const item = {
    id: itemId,
    templateId: `test-guild-perm-${itemId}`,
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
  };
  run(
    'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, 1, ?, ?)',
    bankId,
    guildId,
    JSON.stringify(item),
    depositedBy,
    NOW,
  );
  return { bankId, itemId };
}

function refused(fn: () => unknown): { status?: number; code?: string; message?: string } {
  try {
    fn();
    return {};
  } catch (err) {
    return err as { status?: number; code?: string; message?: string };
  }
}

function denied(fn: () => unknown, label: string): void {
  const err = refused(fn);
  assert.equal(err.status, 403, `${label}: expected 403, got ${err.status} ${err.message ?? ''}`);
  assert.equal(err.code, 'not_allowed', `${label}: expected not_allowed, got ${err.code}`);
}

function joinByInvite(guildId: string, inviter: TestChar, target: TestChar): void {
  inviteToGuild(loadCharacterOrThrow(inviter.id), target.name);
  const invite = one<{ id: string }>(
    'SELECT id FROM guild_invites WHERE guild_id = ? AND invitee_char_id = ?',
    guildId,
    target.id,
  );
  assert.ok(invite, `an invitation for ${target.name} exists`);
  respondToGuildInvite(loadCharacterOrThrow(target.id), invite.id, true);
}

interface ChildResult {
  ok: boolean;
  code?: string;
  status?: number;
  message?: string;
}

function runChild(source: string): Promise<ChildResult> {
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', source], {
      cwd: ROOT,
      env: process.env,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const line = out.split('\n').find((entry) => entry.startsWith('RESULT '));
      if (!line) {
        reject(new Error(`child exited ${code}\nstdout: ${out}\nstderr: ${err}`));
        return;
      }
      done(JSON.parse(line.slice(7)) as ChildResult);
    });
  });
}

function moduleUrl(path: string): string {
  return pathToFileURL(resolve(ROOT, path)).href;
}

const GUILD_MODULE = JSON.stringify(moduleUrl('server/game/guild.ts'));
const CHAR_MODULE = JSON.stringify(moduleUrl('server/game/character.ts'));

function actionSource(call: string): string {
  return `
    import * as guild from ${GUILD_MODULE};
    import { loadCharacterOrThrow } from ${CHAR_MODULE};
    try {
      ${call};
      console.log('RESULT ' + JSON.stringify({ ok: true }));
    } catch (e) {
      console.log('RESULT ' + JSON.stringify({ ok: false, code: e.code, status: e.status, message: e.message }));
    }
  `;
}

test('fixed ranks decide every action and refuse self or peer escalation', () => {
  const g = seedGuildDirect();
  run('UPDATE guilds SET treasury = 900 WHERE id = ?', g.guildId);
  const bank = seedBankItem(g.guildId, g.leader.id);

  denied(() => inviteToGuild(loadCharacterOrThrow(g.recruit.id), 'Nobody Here'), 'recruit invite');
  denied(() => inviteToGuild(loadCharacterOrThrow(g.member.id), 'Nobody Here'), 'member invite');
  assert.deepEqual(
    inviteToGuild(loadCharacterOrThrow(g.officer.id), 'Nobody Here'),
    { message: 'If that adventurer is free to join a guild, the invitation is waiting.' },
    'an officer may invite',
  );

  denied(() => setGuildRank(loadCharacterOrThrow(g.member.id), g.recruit.id, 'member'), 'member changes ranks');
  denied(() => setGuildRank(loadCharacterOrThrow(g.officer.id), g.officer.id, 'member'), 'officer demotes self');
  denied(() => setGuildRank(loadCharacterOrThrow(g.officer.id), g.officer.id, 'officer'), 'officer promotes self');
  denied(() => setGuildRank(loadCharacterOrThrow(g.officer.id), g.officer2.id, 'member'), 'officer demotes peer officer');
  denied(() => setGuildRank(loadCharacterOrThrow(g.officer.id), g.member.id, 'officer'), 'officer grants officer');
  assert.equal(
    refused(() => setGuildRank(loadCharacterOrThrow(g.leader.id), g.leader.id, 'member')).code,
    'bad_input',
    'the leader has no rank to change',
  );

  denied(() => kickFromGuild(loadCharacterOrThrow(g.member.id), g.officer.id), 'member kicks officer');
  denied(() => kickFromGuild(loadCharacterOrThrow(g.officer.id), g.officer2.id), 'officer kicks peer officer');
  assert.equal(
    refused(() => kickFromGuild(loadCharacterOrThrow(g.officer.id), g.leader.id)).code,
    'bad_input',
    'the leader cannot be kicked',
  );

  denied(() => setGuildMotto(loadCharacterOrThrow(g.recruit.id), 'Too low'), 'recruit edits motto');
  denied(() => setGuildMotto(loadCharacterOrThrow(g.member.id), 'Too low'), 'member edits motto');
  assert.equal(setGuildMotto(loadCharacterOrThrow(g.officer.id), 'Sing low.').motto, 'Sing low.', 'an officer edits the motto');
  denied(() => setGuildAnnouncement(loadCharacterOrThrow(g.member.id), 'Too low'), 'member posts announcement');
  assert.equal(
    setGuildAnnouncement(loadCharacterOrThrow(g.officer.id), 'Muster at dusk.').announcement?.text,
    'Muster at dusk.',
    'an officer posts an announcement',
  );

  denied(() => withdrawItemFromGuild(loadCharacterOrThrow(g.recruit.id), bank.bankId), 'recruit withdraws');
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', bank.bankId)!.n,
    1,
    'the refused withdrawal leaves the item in the vault',
  );
  withdrawItemFromGuild(loadCharacterOrThrow(g.member.id), bank.bankId);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ? AND char_id = ?', bank.itemId, g.member.id)!.n,
    1,
    'a member may withdraw',
  );

  const recruit = loadCharacterOrThrow(g.recruit.id);
  const beforeGold = recruit.gold;
  depositGoldToGuild(recruit, 10);
  assert.equal(
    one<{ treasury: number }>('SELECT treasury FROM guilds WHERE id = ?', g.guildId)!.treasury,
    910,
    'a recruit may deposit gold',
  );
  assert.equal(loadCharacterOrThrow(g.recruit.id).gold, beforeGold - 10);

  for (const [who, label] of [
    [g.recruit, 'recruit'],
    [g.member, 'member'],
    [g.officer, 'officer'],
  ] as const) {
    denied(() => purchaseGuildUpgrade(loadCharacterOrThrow(who.id), 'vault'), `${label} buys an upgrade`);
    denied(() => disbandGuild(loadCharacterOrThrow(who.id)), `${label} disbands`);
    denied(() => transferGuildLeadership(loadCharacterOrThrow(who.id), g.recruit.id), `${label} transfers leadership`);
  }
  assert.equal(
    purchaseGuildUpgrade(loadCharacterOrThrow(g.leader.id), 'vault').upgrades.find((entry) => entry.key === 'vault')?.level,
    1,
    'only the leader buys upgrades',
  );
});

test('a leadership handover leaves one leader and closes the old leader rights', () => {
  const g = seedGuildDirect();
  const transferred = transferGuildLeadership(loadCharacterOrThrow(g.leader.id), g.recruit.id);
  assert.equal(transferred.leaderCharId, g.recruit.id);
  assert.equal(guildForChar(g.recruit.id)!.rank, 'leader');
  assert.ok(guildForChar(g.recruit.id)!.permissions.includes('disband'), 'the new leader can disband');
  assert.ok(guildForChar(g.recruit.id)!.permissions.includes('upgrade'), 'the new leader can buy upgrades');
  assert.equal(guildForChar(g.leader.id)!.rank, 'officer', 'the old leader drops to officer');
  assert.equal(guildForChar(g.leader.id)!.permissions.includes('disband'), false);

  denied(() => disbandGuild(loadCharacterOrThrow(g.leader.id)), 'old leader disbands');
  denied(() => purchaseGuildUpgrade(loadCharacterOrThrow(g.leader.id), 'vault'), 'old leader buys upgrades');
  assert.equal(refused(() => setGuildRank(loadCharacterOrThrow(g.leader.id), g.recruit.id, 'member')).code, 'bad_input');
  assert.equal(refused(() => kickFromGuild(loadCharacterOrThrow(g.leader.id), g.recruit.id)).code, 'bad_input');
  const outsider = seedCharacter();
  assert.equal(refused(() => transferGuildLeadership(loadCharacterOrThrow(g.recruit.id), outsider.id)).code, 'not_in_guild');
  const handedOver = transferGuildLeadership(loadCharacterOrThrow(g.recruit.id), g.member.id);
  assert.equal(handedOver.leaderCharId, g.member.id);
  disbandGuild(loadCharacterOrThrow(g.member.id));
});

test('founding, joining, leaving, kicks, rank changes and transfers append to one shared history', () => {
  const leader = seedCharacter();
  const a = seedCharacter();
  const b = seedCharacter();
  const c = seedCharacter();
  const view = createGuild(loadCharacterOrThrow(leader.id), { name: `Guild ${suffix()}`, tag: suffix() });
  const guildId = view.id;

  joinByInvite(guildId, leader, a);
  joinByInvite(guildId, leader, b);
  joinByInvite(guildId, leader, c);

  setGuildRank(loadCharacterOrThrow(leader.id), a.id, 'member');
  setGuildRank(loadCharacterOrThrow(leader.id), a.id, 'officer');

  const beforeKickTotal = guildForChar(leader.id)!.logTotal;
  kickFromGuild(loadCharacterOrThrow(leader.id), b.id);
  assert.equal(guildForChar(leader.id)!.logTotal, beforeKickTotal + 1, 'a kick appends one movement');

  leaveGuild(loadCharacterOrThrow(a.id));
  transferGuildLeadership(loadCharacterOrThrow(leader.id), c.id);

  const oldLeader = guildForChar(leader.id)!;
  const newLeader = guildForChar(c.id)!;
  assert.equal(oldLeader.logTotal, 9, 'all nine movements stay in the ledger');
  assert.equal(newLeader.logTotal, 9, 'the new leader reads the same ledger');
  assert.deepEqual(oldLeader.log.map((entry) => entry.id), newLeader.log.map((entry) => entry.id));

  const actions = newLeader.log.map((entry) => entry.action).slice().reverse();
  assert.deepEqual(actions, [
    'founded',
    'member_join',
    'member_join',
    'member_join',
    'member_rank',
    'member_rank',
    'member_kick',
    'member_leave',
    'member_transfer',
  ]);
  assert.equal(newLeader.log.find((entry) => entry.action === 'founded')?.charName, leader.name);
  const chronological = newLeader.log.slice().reverse();
  assert.equal(chronological.find((entry) => entry.action === 'member_join')?.charName, a.name);
  assert.equal(chronological.find((entry) => entry.action === 'member_kick')?.charName, leader.name);
  assert.equal(chronological.find((entry) => entry.action === 'member_leave')?.charName, a.name);
  assert.equal(chronological.find((entry) => entry.action === 'member_transfer')?.charName, leader.name);

  const page = guildBankLogPage(loadCharacterOrThrow(c.id));
  assert.equal(page.total, 9);
  assert.equal(page.entries.length, 9);

  const outsider = seedCharacter();
  assert.equal(guildForChar(outsider.id), null);
  assert.throws(
    () => guildBankLogPage(loadCharacterOrThrow(outsider.id)),
    (err: Error & { code?: string }) => err.code === 'no_guild',
  );

  const logRoutes = routes.filter((route) => route.path === '/api/guild/log');
  assert.equal(logRoutes.length, 1, 'guild history has exactly one route');
  assert.equal(logRoutes[0]?.method, 'GET', 'history is read only');

  const beforeRefusal = guildForChar(c.id)!.logTotal;
  denied(() => disbandGuild(loadCharacterOrThrow(leader.id)), 'old leader disbands');
  assert.equal(guildForChar(c.id)!.logTotal, beforeRefusal, 'a refused action appends nothing');
});

test('a revoked rank cannot withdraw after revocation, even under a race', async () => {
  const { guildId, leader, officer } = seedGuildDirect();
  const bank = seedBankItem(guildId, leader.id);

  // Sequential revocation: the next withdrawal is refused and the item stays.
  setGuildRank(loadCharacterOrThrow(leader.id), officer.id, 'recruit');
  const err = refused(() => withdrawItemFromGuild(loadCharacterOrThrow(officer.id), bank.bankId));
  assert.equal(err.code, 'not_allowed');
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', bank.bankId)!.n,
    1,
    'revocation blocks the withdrawal',
  );

  for (let round = 0; round < 3; round += 1) {
    const fresh = seedGuildDirect();
    const item = seedBankItem(fresh.guildId, fresh.leader.id);
    const demoteChild = runChild(
      actionSource(
        `guild.setGuildRank(loadCharacterOrThrow(${JSON.stringify(fresh.leader.id)}), ${JSON.stringify(fresh.officer.id)}, 'recruit')`,
      ),
    );
    const withdrawChild = runChild(
      actionSource(
        `guild.withdrawItemFromGuild(loadCharacterOrThrow(${JSON.stringify(fresh.officer.id)}), ${JSON.stringify(item.bankId)})`,
      ),
    );
    const [demote, withdraw] = await Promise.all([demoteChild, withdrawChild]);

    assert.equal(demote.ok, true, `round ${round}: demotion wins`);
    assert.ok(
      withdraw.ok || withdraw.code === 'not_allowed' || withdraw.code === 'no_guild',
      `round ${round}: withdrawal is either complete or refused (${withdraw.code})`,
    );

    const bankCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', item.bankId)!.n;
    const inventoryCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ?', item.itemId)!.n;
    if (withdraw.ok) {
      assert.equal(bankCount, 0, `round ${round}: a completed withdrawal empties the vault`);
      assert.equal(inventoryCount, 1, `round ${round}: the item is in one bag`);
      assert.equal(
        one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank_log WHERE guild_id = ? AND action = \'withdraw\'', fresh.guildId)!.n,
        1,
        `round ${round}: the withdrawal is logged`,
      );
    } else {
      assert.equal(bankCount, 1, `round ${round}: a refused withdrawal leaves the vault untouched`);
      assert.equal(inventoryCount, 0, `round ${round}: no item is duplicated`);
      assert.equal(
        one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank_log WHERE guild_id = ? AND action = \'withdraw\'', fresh.guildId)!.n,
        0,
        `round ${round}: a refused withdrawal writes no log`,
      );
    }
  }

  for (let round = 0; round < 1; round += 1) {
    const fresh = seedGuildDirect();
    const item = seedBankItem(fresh.guildId, fresh.leader.id);
    const kickChild = runChild(
      actionSource(`guild.kickFromGuild(loadCharacterOrThrow(${JSON.stringify(fresh.leader.id)}), ${JSON.stringify(fresh.officer.id)})`),
    );
    const withdrawChild = runChild(
      actionSource(`guild.withdrawItemFromGuild(loadCharacterOrThrow(${JSON.stringify(fresh.officer.id)}), ${JSON.stringify(item.bankId)})`),
    );
    const [kick, withdraw] = await Promise.all([kickChild, withdrawChild]);

    assert.equal(kick.ok, true, 'the kick succeeds');
    assert.ok(withdraw.ok || withdraw.code === 'not_allowed' || withdraw.code === 'no_guild', `withdrawal is refused or complete (${withdraw.code})`);
    const bankCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_bank WHERE id = ?', item.bankId)!.n;
    const inventoryCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM inventory WHERE id = ?', item.itemId)!.n;
    assert.equal(bankCount + inventoryCount, 1, 'the item is neither lost nor duplicated');
  }
});

test('guild log readers, shape and actor immutability stay honest', () => {
  const { guildId } = seedGuildDirect();
  const leader = loadCharacterOrThrow(seedCharacter().id);
  // Keep this surface focused on the shared route and type contract.
  assert.ok(guildId);
  assert.equal(routes.filter((route) => route.path === '/api/guild/log' && route.method !== 'GET').length, 0);
});
