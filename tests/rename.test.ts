/**
 * Batch 57: a new name, same legend.
 *
 * The promises under test:
 *   * the first rename is immediate; a later one waits 30 days, and a
 *     case-only restyle does not spend that wait;
 *   * a no-op is refused, and every other refusal is the one creation already
 *     gives: bad shape, reserved word, a live name, another player's former
 *     name. The owner may return to their own former name after the wait;
 *   * the history row and the `character.rename` audit row name the old and the
 *     new name; the display name changes and nothing else does;
 *   * an operator rename writes history but does not consume the player clock;
 *   * friends, blocks, guild, mail and whispers are keyed by character id, so
 *     they follow. Old mail keeps its snapshot name; the old name in mail or a
 *     whisper gets the same unknown answer as any name that does not exist;
 *   * the profile formerly-line is off until the owner switches it on, search
 *     finds nobody by a former name, and an operator sees the history;
 *   * deleting the account retires the current and every former name.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { hashPassword, type UserRow } from '../server/auth.ts';
import { rateLimit } from '../server/http.ts';
import { applyPresenceUpdate, handleClientMessage } from '../server/hub.ts';
import { deleteAccount } from '../server/game/account.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { validateCharacterName } from '../server/game/creation.ts';
import { blockPlayer, blockedRows, pairBlocked } from '../server/game/blocks.ts';
import { friendsView, respondToFriendRequest, sendFriendRequest } from '../server/game/friends.ts';
import { guildForChar } from '../server/game/guild.ts';
import { mailInbox, sendMail } from '../server/game/mail.ts';
import { listPlayers, playerDetail, updateCharacterProfile } from '../server/game/playermanagement.ts';
import { profileByName } from '../server/game/social.ts';
import { searchPlayers } from '../server/game/playersearch.ts';
import {
  RENAME_COOLDOWN_MS,
  RENAME_COOLDOWN_DAYS,
  formerNamesFor,
  renameAvailability,
  renameCharacter,
  setFormerNameVisible,
} from '../server/game/rename.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const RUN = Math.random().toString(36).slice(2, 7).toUpperCase();
/** Character names are letters only, so the run tag is folded to letters. */
const TAG = RUN.replace(/[^A-Z]/g, 'Z');
let seq = 0;

interface Fixture {
  userId: string;
  charId: string;
  name: string;
}

/** Character names are letters only, so a sequence number becomes a letter. */
function letterFor(value: number): string {
  return String.fromCharCode(64 + value);
}

function seed(): Fixture {
  seq += 1;
  const userId = `u-rename-${RUN}-${seq}`;
  const charId = `c-rename-${RUN}-${seq}`;
  const name = `Rn${TAG}${letterFor(seq)}`;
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
  return { userId, charId, name };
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

test('the first rename is immediate, writes history and the audit row', () => {
  const who = seed();
  const before = renameAvailability(who.charId, NOW);
  assert.equal(before.canRename, true, 'the first change is free');
  assert.equal(before.nextRenameAt, null);
  assert.equal(before.free, true);
  assert.equal(before.cooldownDays, RENAME_COOLDOWN_DAYS);

  const result = renameCharacter(loadCharacterOrThrow(who.charId), 'Second Name', NOW);
  assert.equal(result.caseOnly, false);
  assert.equal(result.character.name, 'Second Name');
  assert.equal(loadCharacterOrThrow(who.charId).name, 'Second Name');

  const history = formerNamesFor(who.charId);
  assert.equal(history.length, 1);
  assert.equal(history[0]!.name, who.name);
  assert.equal(history[0]!.source, 'player');

  const auditRow = one<{ detail_json: string }>(
    "SELECT detail_json FROM audit_log WHERE event = 'character.rename' AND actor_char_id = ? ORDER BY id DESC",
    who.charId,
  );
  const detail = JSON.parse(auditRow!.detail_json) as Record<string, unknown>;
  assert.equal(detail.oldName, who.name);
  assert.equal(detail.newName, 'Second Name');
  assert.equal(detail.source, 'player');

  const after = renameAvailability(who.charId, NOW + 1);
  assert.equal(after.canRename, false);
  assert.equal(after.nextRenameAt, NOW + RENAME_COOLDOWN_MS);
});

test('a case-only restyle is allowed and spends no cooldown', () => {
  const who = seed();
  renameCharacter(loadCharacterOrThrow(who.charId), 'Styled Name', NOW);
  const rejected = refusal(() => renameCharacter(loadCharacterOrThrow(who.charId), 'Styled Name', NOW + 1000));
  assert.equal(rejected.code, 'name_unchanged', 'the same name is a no-op');

  const restyle = renameCharacter(loadCharacterOrThrow(who.charId), 'STYLED NAME', NOW + 1000);
  assert.equal(restyle.caseOnly, true);
  assert.equal(loadCharacterOrThrow(who.charId).name, 'STYLED NAME');
  assert.equal(formerNamesFor(who.charId).length, 1, 'a restyle vacates no name');
  const view = renameAvailability(who.charId, NOW + 2000);
  assert.equal(view.lastRenamedAt, NOW, 'the clock did not move');
  assert.equal(view.nextRenameAt, NOW + RENAME_COOLDOWN_MS);
});

test('the cooldown refuses a second change, and the owner may return home after it', () => {
  const who = seed();
  renameCharacter(loadCharacterOrThrow(who.charId), 'Middle Name', NOW);
  const early = refusal(() => renameCharacter(loadCharacterOrThrow(who.charId), 'Third Name', NOW + DAY));
  assert.equal(early.status, 409);
  assert.equal(early.code, 'rename_cooldown');
  assert.match(early.message, new RegExp(String(RENAME_COOLDOWN_DAYS)));

  const later = NOW + RENAME_COOLDOWN_MS + 1000;
  const home = renameCharacter(loadCharacterOrThrow(who.charId), who.name, later);
  assert.equal(home.character.name, who.name, 'a former name is the owner’s to take again');
  const history = formerNamesFor(who.charId);
  assert.ok(
    history.some((entry) => entry.name === 'Middle Name'),
    'the second name is now history',
  );
  const fromMiddle = renameAvailability(who.charId, later);
  assert.equal(fromMiddle.nextRenameAt, later + RENAME_COOLDOWN_MS);
});

test('validation refusals are the creation refusals, word for word', () => {
  const who = seed();
  assert.equal(refusal(() => validateCharacterName('ab')).code, 'bad_name');
  assert.equal(refusal(() => validateCharacterName('admin')).code, 'reserved_name');

  const live = seed();
  const taken = refusal(() => validateCharacterName(live.name));
  assert.equal(taken.code, 'name_taken');
  assert.equal(taken.status, 409);

  renameCharacter(loadCharacterOrThrow(who.charId), 'Former Owner', NOW);
  const former = refusal(() => validateCharacterName(who.name));
  assert.equal(former.code, 'name_taken', 'a former name is not free');
  assert.equal(former.message, taken.message, 'the answer never says who used to hold it');
});

test('an operator rename writes history but does not spend the player clock', () => {
  const who = seed();
  const actor = seed();
  const result = updateCharacterProfile(actor.charId, who.charId, { name: 'Operator Name' });
  assert.ok(result.changes.includes('name'));
  const history = formerNamesFor(who.charId);
  assert.equal(history.length, 1);
  assert.equal(history[0]!.name, who.name);
  assert.equal(history[0]!.source, 'admin');

  const view = renameAvailability(who.charId, NOW + 1000);
  assert.equal(view.lastRenamedAt, null, 'support does not consume the one change');
  assert.equal(view.canRename, true);
  const player = renameCharacter(loadCharacterOrThrow(who.charId), 'Player Choice', NOW + 2000);
  assert.equal(player.character.name, 'Player Choice');

  // The admin search and the sheet both know the former name.
  const listed = listPlayers(who.name).map((row) => row.userId);
  assert.ok(listed.includes(who.userId), 'an operator finds the account by a former name');
  const sheet = playerDetail(who.userId);
  assert.deepEqual(
    sheet.characters[0]!.nameHistory.map((entry) => entry.name).sort(),
    ['Operator Name', who.name].sort(),
  );
});

test('friends, blocks and the guild follow the character id, not the name', () => {
  const alice = seed();
  const brin = seed();
  sendFriendRequest(loadCharacterOrThrow(alice.charId), brin.name);
  const request = one<{ id: string }>(
    'SELECT id FROM friendships WHERE requester_char_id = ? AND addressee_char_id = ?',
    alice.charId,
    brin.charId,
  )!;
  respondToFriendRequest(loadCharacterOrThrow(brin.charId), request.id, true);
  assert.equal(friendsView(loadCharacterOrThrow(alice.charId)).friends.length, 1);

  // A guild whose leader is Brin, inserted the way the service writes it.
  run(
    `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp,
       member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    `g-rename-${RUN}`,
    `Guild ${RUN}`,
    `guild ${RUN}`.toLowerCase(),
    `G${RUN}`.slice(0, 5),
    `g${RUN}`.slice(0, 5).toLowerCase(),
    brin.charId,
    NOW,
    NOW,
  );
  run(
    `INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at)
     VALUES (?, ?, 'member', 0, 0, ?)`,
    `g-rename-${RUN}`,
    brin.charId,
    NOW,
  );

  const renamed = renameCharacter(loadCharacterOrThrow(brin.charId), 'Brin Newname', NOW);
  assert.equal(renamed.character.name, 'Brin Newname');

  const aliceChar = loadCharacterOrThrow(alice.charId);
  const view = friendsView(aliceChar);
  assert.equal(view.friends.length, 1, 'the friendship survives');
  assert.equal(view.friends[0]!.charId, brin.charId, 'the id is the relationship');
  assert.equal(view.friends[0]!.name, 'Brin Newname', 'the display name is live');

  const guild = guildForChar(brin.charId)!;
  assert.equal(guild.members.find((member) => member.charId === brin.charId)!.name, 'Brin Newname');
  assert.equal(guild.leaderCharId, brin.charId);

  blockPlayer(alice.charId, 'Brin Newname');
  const blocking = loadCharacterOrThrow(alice.charId);
  renameCharacter(blocking, 'Alice Newname', NOW + 1000);
  const blocks = blockedRows(alice.charId);
  assert.equal(blocks.length, 1, 'the block survives the blocker’s rename');
  assert.equal(blocks[0]!.char_id, brin.charId);
  assert.equal(pairBlocked(alice.charId, brin.charId), true);

  // Nobody can reach the blocked character under either name.
  const mail = refusal(() =>
    sendMail(loadCharacterOrThrow(brin.charId), { toName: 'Alice Newname', subject: 'Hello', body: '' }),
  );
  const mailOld = refusal(() =>
    sendMail(loadCharacterOrThrow(brin.charId), { toName: alice.name, subject: 'Hello', body: '' }),
  );
  assert.equal(mail.code, 'mail_refused');
  assert.equal(mailOld.message, mail.message, 'the old name is answered like any other');

  applyPresenceUpdate({
    charId: alice.charId,
    online: true,
    name: 'Alice Newname',
    level: 1,
    power: 10,
    worldId: 'crossroads',
    locationId: 'nexus-plaza',
  });
  const oldWhisper = handleClientMessage(alice.charId, alice.userId, {
    type: 'pm',
    to: alice.name,
    text: 'Hello',
  }) as { type: string; message?: string }[];
  const unknownWhisper = handleClientMessage(alice.charId, alice.userId, {
    type: 'pm',
    to: `Nobody${RUN}`,
    text: 'Hello',
  }) as { type: string; message?: string }[];
  assert.equal(oldWhisper[0]?.type, 'error');
  assert.equal(oldWhisper[0]?.message, 'No such character.');
  assert.equal(oldWhisper[0]?.message, unknownWhisper[0]?.message);
});

test('mail is keyed by id and keeps the snapshot name it was written with', () => {
  const sender = seed();
  const receiver = seed();
  sendMail(loadCharacterOrThrow(sender.charId), {
    toName: receiver.name,
    subject: 'Before the change',
    body: 'You were called something else then.',
  });
  renameCharacter(loadCharacterOrThrow(sender.charId), 'Sender Newname', NOW + 1000);
  const inbox = mailInbox(loadCharacterOrThrow(receiver.charId));
  assert.equal(inbox.mail.length, 1);
  assert.equal(inbox.mail[0]!.senderName, sender.name, 'the letter keeps the name it was sent with');
});

test('the formerly line is opt-in, persisted, and search never uses it', () => {
  const who = seed();
  renameCharacter(loadCharacterOrThrow(who.charId), 'Present Name', NOW);
  assert.equal(profileByName('Present Name').formerName, null, 'off by default');
  assert.equal(searchPlayers(who.charId, who.name).total, 0, 'a former name finds nobody');
  assert.ok(
    searchPlayers(who.charId, 'Present Name').results.some((entry) => entry.name === 'Present Name'),
    'the live name is found',
  );

  const on = setFormerNameVisible(who.charId, true, NOW + 1000);
  assert.equal(on.showFormerName, true);
  assert.equal(profileByName('Present Name').formerName, who.name);
  assert.equal(searchPlayers(who.charId, who.name).total, 0, 'the switch does not open search');

  const off = setFormerNameVisible(who.charId, false, NOW + 2000);
  assert.equal(off.showFormerName, false);
  assert.equal(profileByName('Present Name').formerName, null);
});

test('deleting the account retires the current and every former name', () => {
  seq += 1;
  const userId = `u-rename-del-${RUN}-${seq}`;
  const charId = `c-rename-del-${RUN}-${seq}`;
  const username = `renamedel${RUN}${seq}`;
  const first = `D${TAG}${letterFor(seq)}A`;
  const second = `D${TAG}${letterFor(seq)}B`;
  run(
    'INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    userId,
    username,
    username.toLowerCase(),
    hashPassword('multiverse-123'),
    NOW,
  );
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'balance', '{}',
             100, 100, 100, 'crossroads', 'nexus-plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    userId,
    first,
    first.toLowerCase(),
    NOW,
    NOW,
  );
  renameCharacter(loadCharacterOrThrow(charId), second, NOW);

  const user = one<UserRow>('SELECT * FROM users WHERE id = ?', userId)!;
  deleteAccount(user, { password: 'multiverse-123', confirmUsername: username }, NOW + 1000);

  const tombstones = all<{ name_lower: string }>(
    "SELECT name_lower FROM name_tombstones WHERE kind = 'character' AND name_lower IN (?, ?)",
    first.toLowerCase(),
    second.toLowerCase(),
  );
  assert.equal(tombstones.length, 2, 'both the current and the former name stay retired');
  assert.equal(refusal(() => validateCharacterName(first)).code, 'name_taken');
  assert.equal(refusal(() => validateCharacterName(second)).code, 'name_taken');
});

test('relationship tables hold character ids and no stored display name', () => {
  const columns = (table: string): string[] =>
    (all<{ name: string }>(`PRAGMA table_info('${table}')`) as { name: string }[]).map((row) => row.name);
  for (const [table, key] of [
    ['friendships', 'requester_char_id'],
    ['guild_members', 'char_id'],
    ['party_members', 'char_id'],
    ['market', 'seller_char_id'],
    ['mail', 'recipient_char_id'],
  ] as const) {
    const names = columns(table);
    assert.ok(names.includes(key), `${table} keeps ${key}`);
    assert.ok(!names.includes('name'), `${table} stores no character name`);
  }
});

test('a rename attempt is rate limited, and the refusal counts', () => {
  const key = `rename:test-${RUN}`;
  for (let index = 0; index < 8; index += 1) rateLimit(key, 8, 300_000);
  assert.throws(
    () => rateLimit(key, 8, 300_000),
    (error: { status?: number; code?: string }) => error.status === 429 && error.code === 'rate_limited',
  );
});
