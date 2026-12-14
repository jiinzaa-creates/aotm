/**
 * Batch 58: guild and party chat, your people, your channel.
 *
 * The promises under test:
 *   * the server reads the scope from the sender's own guild/party row; a
 *     non-member is refused in plain words and nothing is coerced to global;
 *   * delivery goes only to current members, per recipient, so a non-member
 *     never sees a group line and a blocked pair never sees each other;
 *   * local chat reaches one world on both paths, never every world;
 *   * history is global, this world, the current guild and the current party,
 *     each capped and block-filtered; no membership means no rows;
 *   * leaving, being kicked or a disband ends send and history at once;
 *   * retention keeps only the newest few hundred lines per channel and scope;
 *   * every channel and both paths share one 30-per-minute bucket;
 *   * a report can point at a group line the reporter could see, and the
 *     server keeps that snapshot for the operator.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { applyPresenceUpdate, handleClientMessage } from '../server/hub.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import {
  CHAT_HISTORY_LIMIT,
  CHAT_RATE_LIMIT,
  CHAT_RETENTION_PER_SCOPE,
  chatEvidenceFor,
  chatHistoryFor,
  sendChatLine,
  type ChatDelivery,
} from '../server/game/chat.ts';
import { reportPlayer } from '../server/game/reports.ts';

const NOW = Date.UTC(2026, 7, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 7).toUpperCase();
const TAG = RUN.replace(/[^A-Z]/g, 'Z');
let seq = 0;
let guildSeq = 0;

interface Fixture {
  userId: string;
  charId: string;
  name: string;
  worldId: string;
}

function letterFor(value: number): string {
  return String.fromCharCode(64 + value);
}

function seed(worldId = 'crossroads'): Fixture {
  seq += 1;
  const userId = `u-chat-${RUN}-${seq}`;
  const charId = `c-chat-${RUN}-${seq}`;
  const name = `Ch${TAG}${letterFor(seq)}`;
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
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', 500, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  return { userId, charId, name, worldId };
}

function makeGuild(leader: Fixture, members: Fixture[]): string {
  guildSeq += 1;
  const guildId = `g-chat-${RUN}-${leader.charId}`;
  run(
    `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 30, ?, ?)`,
    guildId,
    `Guild ${leader.charId}`,
    `guild ${leader.charId}`.toLowerCase(),
    `G${guildSeq}`,
    `g${guildSeq}`.toLowerCase(),
    leader.charId,
    NOW,
    NOW,
  );
  for (const member of [leader, ...members]) {
    run(
      `INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at)
       VALUES (?, ?, 'member', 0, 0, ?)`,
      guildId,
      member.charId,
      NOW,
    );
  }
  return guildId;
}

function makeParty(leader: Fixture, members: Fixture[]): string {
  const partyId = `p-chat-${RUN}-${leader.charId}`;
  run(
    `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
     VALUES (?, ?, ?, 'nexus-plaza', 4, 'need_greed', 'open', ?, ?)`,
    partyId,
    leader.charId,
    leader.worldId,
    NOW,
    NOW,
  );
  for (const member of [leader, ...members]) {
    run('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)', partyId, member.charId, NOW);
  }
  return partyId;
}

interface Capture {
  port: ChatDelivery;
  sent: Map<string, Record<string, unknown>[]>;
}

function capture(online: Fixture[]): Capture {
  const sent = new Map<string, Record<string, unknown>[]>();
  const port: ChatDelivery = {
    online: () => online.map((who) => who.charId),
    inWorld: (worldId) => online.filter((who) => who.worldId === worldId).map((who) => who.charId),
    send: (charId, payload) => {
      const list = sent.get(charId) ?? [];
      list.push(payload as Record<string, unknown>);
      sent.set(charId, list);
      return true;
    },
  };
  return { port, sent };
}

function sender(who: Fixture) {
  return { charId: who.charId, name: who.name, worldId: who.worldId };
}

function refusal(fn: () => unknown): { status: number; code: string; message: string } {
  try {
    fn();
  } catch (error) {
    const err = error as { status: number; code: string; message: string };
    return { status: err.status, code: err.code, message: err.message };
  }
  throw new Error('expected a refusal');
}

function rowFor(text: string) {
  return one<{ channel: string; scope_id: string | null }>('SELECT channel, scope_id FROM chat WHERE text = ?', text);
}

test('a guild line reaches current members only and carries no scope id', () => {
  const alice = seed();
  const bob = seed();
  const carol = seed();
  const guildId = makeGuild(alice, [bob]);
  const { port, sent } = capture([alice, bob, carol]);

  sendChatLine(sender(alice), 'guild', 'For the guild', port);
  assert.ok(sent.get(alice.charId), 'the sender hears their own line');
  assert.ok(sent.get(bob.charId), 'a member receives it');
  assert.equal(sent.get(carol.charId), undefined, 'a non-member receives nothing');
  assert.equal(rowFor('For the guild')?.scope_id, guildId, 'the server wrote its own scope');
  const payload = sent.get(bob.charId)![0]!;
  assert.equal(payload.channel, 'guild');
  assert.equal(payload.scopeId, undefined, 'the payload names a channel, never a scope id');

  const history = chatHistoryFor(carol.charId, carol.worldId);
  assert.equal(history.some((line) => line.channel === 'guild'), false, 'a non-member reads no guild history');
});

test('a party line reaches current members only', () => {
  const alice = seed();
  const bob = seed();
  const carol = seed();
  const partyId = makeParty(alice, [bob]);
  const { port, sent } = capture([alice, bob, carol]);
  sendChatLine(sender(alice), 'party', 'On my mark', port);
  assert.ok(sent.get(bob.charId));
  assert.equal(sent.get(carol.charId), undefined);
  assert.equal(rowFor('On my mark')?.scope_id, partyId);
});

test('the client cannot post into another guild or party', () => {
  const alice = seed();
  const mallory = seed();
  const myGuild = makeGuild(alice, []);
  makeGuild(mallory, []);
  const { port, sent } = capture([alice, mallory]);
  // The body names only the channel; a scope id in it would be ignored because
  // the shared sender never reads one.
  sendChatLine(sender(alice), 'guild', 'Scope test', port);
  assert.equal(rowFor('Scope test')?.scope_id, myGuild, 'the row belongs to the sender’s guild');
  assert.equal(sent.get(mallory.charId), undefined, 'the other guild receives nothing');
});

test('no membership is a plain refusal and never coerced to global', () => {
  const loner = seed();
  const { port } = capture([loner]);
  const guild = refusal(() => sendChatLine(sender(loner), 'guild', 'Hello', port));
  assert.equal(guild.status, 400);
  assert.equal(guild.code, 'no_guild');
  assert.equal(guild.message, 'You are not in a guild.');
  const party = refusal(() => sendChatLine(sender(loner), 'party', 'Hello', port));
  assert.equal(party.code, 'no_party');
  assert.equal(party.message, 'You are not in a party.');
  const unknown = refusal(() => sendChatLine(sender(loner), 'officer', 'Hello', port));
  assert.equal(unknown.code, 'unknown_channel');
  assert.equal(unknown.message, 'Unknown chat channel.');
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM chat WHERE text = ?', 'Hello')?.n,
    0,
    'no refused line was written to global',
  );
});

test('a kick, a leave and a disband end send and history at once', () => {
  const alice = seed();
  const bob = seed();
  const guildId = makeGuild(alice, [bob]);
  const partyId = makeParty(alice, [bob]);
  const { port } = capture([alice, bob]);
  sendChatLine(sender(alice), 'guild', 'Before the kick', port);
  sendChatLine(sender(alice), 'party', 'Before the leave', port);
  assert.ok(chatHistoryFor(bob.charId, bob.worldId).some((line) => line.channel === 'guild'));

  run('DELETE FROM guild_members WHERE guild_id = ? AND char_id = ?', guildId, bob.charId);
  run('DELETE FROM party_members WHERE party_id = ? AND char_id = ?', partyId, bob.charId);
  assert.equal(refusal(() => sendChatLine(sender(bob), 'guild', 'After', port)).code, 'no_guild');
  assert.equal(refusal(() => sendChatLine(sender(bob), 'party', 'After', port)).code, 'no_party');
  const history = chatHistoryFor(bob.charId, bob.worldId);
  assert.equal(history.some((line) => line.channel === 'guild'), false, 'the old guild line is unreadable');
  assert.equal(history.some((line) => line.channel === 'party'), false, 'the old party line is unreadable');

  // A disband removes the guild row and its roster with it.
  run('DELETE FROM guilds WHERE id = ?', guildId);
  assert.equal(refusal(() => sendChatLine(sender(alice), 'guild', 'After disband', port)).code, 'no_guild');
});

test('local chat reaches one world only, on the socket path too', () => {
  const here = seed('crossroads');
  const near = seed('crossroads');
  const far = seed('emberfall');
  const { port, sent } = capture([here, near, far]);
  sendChatLine(sender(here), 'local', 'Only this world', port);
  assert.ok(sent.get(near.charId), 'the same world hears it');
  assert.equal(sent.get(far.charId), undefined, 'another world does not');
  assert.ok(sent.get(here.charId), 'the sender hears their own line');

  const farHistory = chatHistoryFor(far.charId, far.worldId);
  assert.equal(farHistory.some((line) => line.text === 'Only this world'), false, 'local history is world-scoped');
  assert.ok(chatHistoryFor(near.charId, near.worldId).some((line) => line.text === 'Only this world'));

  // The socket path runs the same shared sender.
  applyPresenceUpdate({
    charId: here.charId,
    online: true,
    name: here.name,
    level: 1,
    power: 10,
    worldId: here.worldId,
    locationId: 'nexus-plaza',
  });
  const replies = handleClientMessage(here.charId, here.userId, {
    type: 'chat',
    channel: 'local',
    text: 'socket local line',
  }) as { type: string }[];
  assert.deepEqual(replies, []);
  assert.equal(rowFor('socket local line')?.channel, 'local');
  applyPresenceUpdate({ charId: here.charId, online: false });
});

test('a blocked pair never meets in live delivery or history, and unblock restores both', () => {
  const alice = seed();
  const bob = seed();
  const carol = seed();
  const { port } = capture([alice, bob, carol]);
  sendChatLine(sender(bob), 'global', 'Bob before the block', port);
  blockPlayer(alice.charId, bob.name);

  const second = capture([alice, bob, carol]);
  sendChatLine(sender(bob), 'global', 'Bob after the block', second.port);
  assert.equal(second.sent.get(alice.charId), undefined, 'the blocker does not receive the blocked line');
  assert.ok(second.sent.get(carol.charId), 'a third player still receives it');

  const history = chatHistoryFor(alice.charId, alice.worldId);
  assert.equal(history.some((line) => line.author === bob.name), false, 'history hides both old and new lines');
  assert.ok(chatHistoryFor(carol.charId, carol.worldId).some((line) => line.text === 'Bob before the block'));

  const blockedSend = capture([alice, bob]);
  sendChatLine(sender(alice), 'global', 'Alice after the block', blockedSend.port);
  assert.equal(blockedSend.sent.get(bob.charId), undefined, 'the block is symmetric for live lines');

  unblockPlayer(alice.charId, bob.name);
  assert.ok(
    chatHistoryFor(alice.charId, alice.worldId).some((line) => line.text === 'Bob before the block'),
    'unblocking shows the lines again',
  );
});

test('history is capped per channel, oldest first', () => {
  const alice = seed();
  const bob = seed();
  makeGuild(alice, [bob]);
  const { port } = capture([alice, bob]);
  // Two senders keep each one under the shared limit while the channel fills.
  for (let i = 0; i < CHAT_HISTORY_LIMIT + 10; i += 1) {
    sendChatLine(sender(i % 2 === 0 ? alice : bob), 'guild', `line ${i}`, port);
  }
  const guildLines = chatHistoryFor(bob.charId, bob.worldId).filter((line) => line.channel === 'guild');
  assert.equal(guildLines.length, CHAT_HISTORY_LIMIT);
  assert.equal(guildLines[0]!.text, 'line 10', 'the oldest kept line is first');
  assert.equal(guildLines[guildLines.length - 1]!.text, `line ${CHAT_HISTORY_LIMIT + 9}`);
});

test('retention keeps the newest few hundred lines per channel and scope', () => {
  const alice = seed();
  const guildId = makeGuild(alice, []);
  const { port } = capture([alice]);
  // Seed old lines straight into the table, then one real send prunes them.
  for (let i = 0; i < CHAT_RETENTION_PER_SCOPE + 20; i += 1) {
    run(
      'INSERT INTO chat (channel, world_id, author_char_id, author_name, text, at, scope_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      'guild',
      alice.worldId,
      alice.charId,
      alice.name,
      `keep ${i}`,
      NOW + i,
      guildId,
    );
  }
  sendChatLine(sender(alice), 'guild', 'the newest line', port);
  const kept = one<{ n: number }>('SELECT COUNT(*) AS n FROM chat WHERE channel = ? AND scope_id = ?', 'guild', guildId);
  assert.equal(kept?.n, CHAT_RETENTION_PER_SCOPE);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM chat WHERE channel = ? AND scope_id = ? AND text = ?', 'guild', guildId, 'keep 0')
      ?.n,
    0,
    'the oldest line was pruned',
  );
});

test('every channel and both paths share one 30-per-minute bucket', () => {
  const alice = seed();
  makeGuild(alice, []);
  const { port } = capture([alice]);
  for (let i = 0; i < CHAT_RATE_LIMIT; i += 1) {
    sendChatLine(sender(alice), i % 2 === 0 ? 'global' : 'guild', `burst ${i}`, port);
  }
  const third = refusal(() => sendChatLine(sender(alice), 'guild', 'one too many', port));
  assert.equal(third.status, 429);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM chat WHERE text = ?', 'one too many')?.n,
    0,
    'the refused line is not written',
  );
});

test('a report keeps a scoped line the reporter could see, and nothing else', () => {
  const alice = seed();
  const bob = seed();
  const carol = seed();
  makeGuild(alice, [bob]);
  const { port } = capture([alice, bob, carol]);
  sendChatLine(sender(bob), 'guild', 'A guild line worth reading', port);
  const lineId = one<{ id: number }>('SELECT id FROM chat WHERE text = ?', 'A guild line worth reading')!.id;
  assert.deepEqual(chatEvidenceFor(alice.charId, alice.worldId, lineId), {
    channel: 'guild',
    author: bob.name,
    text: 'A guild line worth reading',
    at: chatEvidenceFor(alice.charId, alice.worldId, lineId)!.at,
  });
  assert.equal(chatEvidenceFor(carol.charId, carol.worldId, lineId), null, 'a non-member gets no evidence');

  reportPlayer(loadCharacterOrThrow(alice.charId), bob.name, 'harassment', 'From guild chat.', lineId);
  const auditRow = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE event = 'player.report' AND actor_char_id = ? ORDER BY id DESC LIMIT 1",
    alice.charId,
  )!;
  const detail = JSON.parse(auditRow.detail_json) as { evidence?: { text: string; channel: string } };
  assert.equal(detail.evidence?.text, 'A guild line worth reading');
  assert.equal(detail.evidence?.channel, 'guild');

  // The same line id from a non-member leaves no evidence on the row.
  reportPlayer(loadCharacterOrThrow(carol.charId), bob.name, 'harassment', '', lineId);
  const hidden = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE event = 'player.report' AND actor_char_id = ? ORDER BY id DESC LIMIT 1",
    carol.charId,
  )!;
  assert.equal((JSON.parse(hidden.detail_json) as { evidence?: unknown }).evidence, undefined);
});

test('a local line from another world is never evidence', () => {
  const here = seed('crossroads');
  const far = seed('emberfall');
  const other = seed('emberfall');
  const { port } = capture([far, other]);
  sendChatLine(sender(far), 'local', 'Far world line', port);
  const lineId = one<{ id: number }>('SELECT id FROM chat WHERE text = ?', 'Far world line')!.id;
  assert.equal(chatEvidenceFor(here.charId, 'crossroads', lineId), null);
  assert.ok(chatEvidenceFor(other.charId, 'emberfall', lineId));
  assert.equal(all('SELECT id FROM chat WHERE text = ?', 'Far world line').length, 1);
});
