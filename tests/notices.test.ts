/**
 * The notice board.
 *
 * The promises under test:
 *   * every closed kind has a template and can be written once, and the real
 *     code paths — an invitation, a friend request, a sale, an achievement, a
 *     trade tier, a closed war, a world opening — write the row themselves;
 *   * a player who is offline still gets the row, and a blocked inviter writes
 *     none;
 *   * the cap keeps 100 — read rows first, then unread rows that are not an
 *     invitation — and 30-day expiry removes the rest;
 *   * only the owner can read or mark a row, marking is idempotent, and a
 *     resolved invitation stops counting as unread;
 *   * writing a notice never changes gold or any other character state.
 *
 * The modules are driven directly against the throwaway database from
 * `scripts/test.mjs`, the way the game modules call them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import {
  NOTICE_CAP,
  NOTICE_TTL_MS,
  markNoticesRead,
  noticesFor,
  noticesUnread,
  notify,
  pruneNotices,
  resolveNotice,
  sweepNotices,
} from '../server/notices.ts';
import { NOTICE_ACTIONS, NOTICE_KINDS, isNoticeAction } from '../server/content/notices.ts';
import { addItem, loadCharacterOrThrow } from '../server/game/character.ts';
import { createParty, inviteToParty } from '../server/game/party.ts';
import { createGuild, inviteToGuild } from '../server/game/guild.ts';
import { sendFriendRequest } from '../server/game/friends.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';
import { buyFromMarket, listOnMarket } from '../server/game/inventory.ts';
import { generateItem } from '../server/game/loot.ts';
import { awardFor } from '../server/game/achievements.ts';
import { grantProfessionPoints } from '../server/game/professions.ts';
import { ensureFactionWars, sweepFactionWars } from '../server/game/factionwar.ts';
import { prestige } from '../server/game/prestige.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
// Guild tags are letters only, so digits in RUN must not reach a tag.
const RUN_LETTERS = RUN.replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);
let seq = 0;

function seedCharacter(gold = 0): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-notice-${RUN}-${seq}`;
  const charId = `c-notice-${RUN}-${seq}`;
  const name = `Notice${RUN}${seq}`;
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
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    gold,
    NOW,
    NOW,
  );
  return { userId: user, charId, name };
}

function kindsOf(charId: string): string[] {
  return all<{ kind: string }>('SELECT kind FROM notices WHERE character_id = ? ORDER BY created_at', charId).map(
    (row) => row.kind,
  );
}

function ofKind(charId: string, kind: string) {
  return noticesFor(charId).notices.filter((notice) => notice.kind === kind);
}

test('the two closed sets are consistent and every kind has a template', () => {
  assert.equal(new Set(NOTICE_KINDS).size, NOTICE_KINDS.length);
  assert.equal(new Set(NOTICE_ACTIONS).size, NOTICE_ACTIONS.length);
  for (const action of NOTICE_ACTIONS) assert.ok(isNoticeAction(action));
  assert.equal(isNoticeAction('https://example.com'), false);
  for (const kind of NOTICE_KINDS) {
    const target = seedCharacter();
    notify(target.charId, kind, {});
    const board = noticesFor(target.charId);
    assert.equal(board.notices.length, 1, `${kind} writes one row`);
    assert.equal(board.notices[0]!.kind, kind);
    assert.ok(board.notices[0]!.title.length > 0, `${kind} has a title`);
    assert.ok(board.notices[0]!.body.length > 0, `${kind} has a body`);
    assert.ok(board.notices[0]!.action === null || isNoticeAction(board.notices[0]!.action));
  }
});

test('an invitation reaches an offline player once and is keyed by the invitation', () => {
  const leader = seedCharacter();
  const target = seedCharacter();
  createParty(loadCharacterOrThrow(leader.charId));
  inviteToParty(loadCharacterOrThrow(leader.charId), target.name);

  const board = noticesFor(target.charId);
  assert.equal(board.notices.length, 1);
  assert.equal(board.notices[0]!.kind, 'party_invite');
  assert.match(board.notices[0]!.body, new RegExp(leader.name));
  assert.equal(board.unread, 1);

  // A second invitation to the same person replaces the row, so one notice names
  // the invitation that is actually waiting.
  inviteToParty(loadCharacterOrThrow(leader.charId), target.name);
  assert.equal(noticesFor(target.charId).notices.length, 1);
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM party_invites WHERE invitee_char_id = ?', target.charId)?.n,
    1,
  );
});

test('a guild invitation and a friend request write their own rows and dedupe', () => {
  const founder = seedCharacter(5000);
  const guest = seedCharacter();
  // Guild tags are unique on main: a tag from another suite would collide.
  createGuild(loadCharacterOrThrow(founder.charId), { name: `Guild ${RUN}`, tag: `N${RUN_LETTERS.slice(0, 3)}`.toUpperCase() });
  inviteToGuild(loadCharacterOrThrow(founder.charId), guest.name);

  sendFriendRequest(loadCharacterOrThrow(founder.charId), guest.name);
  sendFriendRequest(loadCharacterOrThrow(founder.charId), guest.name);

  assert.deepEqual(kindsOf(guest.charId).sort(), ['friend_request', 'guild_invite']);
});

test('a blocked inviter writes no notice', () => {
  const leader = seedCharacter();
  const target = seedCharacter();
  blockPlayer(target.charId, leader.name);
  createParty(loadCharacterOrThrow(leader.charId));
  inviteToParty(loadCharacterOrThrow(leader.charId), target.name);
  assert.equal(noticesFor(target.charId).notices.length, 0);
});

test('a sale says so once and the seller’s gold moves only by the payout', () => {
  const seller = seedCharacter();
  const buyer = seedCharacter(1000);
  addItem(seller.charId, generateItem('iron-gauntlet', 'common'), 1);
  const item = all<{ id: string }>('SELECT id FROM inventory WHERE char_id = ?', seller.charId)[0]!;
  listOnMarket(seller.charId, item.id, 50);

  const sellerGold = loadCharacterOrThrow(seller.charId).gold;
  const listing = all<{ id: string }>('SELECT id FROM market WHERE seller_char_id = ?', seller.charId)[0]!;
  buyFromMarket(buyer.charId, listing.id);

  const sold = ofKind(seller.charId, 'market_sold');
  assert.equal(sold.length, 1, 'one sale is one notice');
  assert.match(sold[0]!.body, /50 gold/);
  assert.equal(loadCharacterOrThrow(seller.charId).gold, sellerGold + 47, 'the notice did not change the payout');
});

test('an achievement and a trade tier each say so once', () => {
  const hero = seedCharacter();
  awardFor(hero.charId);
  const first = ofKind(hero.charId, 'achievement').length;
  awardFor(hero.charId);
  assert.equal(ofKind(hero.charId, 'achievement').length, first, 'however often the check runs');

  const smith = seedCharacter();
  grantProfessionPoints(loadCharacterOrThrow(smith.charId), 'gathering', 400);
  grantProfessionPoints(loadCharacterOrThrow(smith.charId), 'gathering', 400);
  const tiers = ofKind(smith.charId, 'profession_tier');
  assert.ok(tiers.length >= 1, 'a tier up writes a notice');
  assert.equal(new Set(tiers.map((notice) => notice.body)).size, tiers.length, 'no tier is said twice');
});

test('a second journey is said once', () => {
  const traveller = seedCharacter();
  run('UPDATE characters SET level = 50 WHERE id = ?', traveller.charId);
  prestige(traveller.charId, { expectedPrestige: 0, keepsake: 'skill' });
  assert.equal(ofKind(traveller.charId, 'prestige').length, 1);
});

test('a world that opens is said once a day, to every character', () => {
  const first = seedCharacter();
  const second = seedCharacter();
  // `changed_at` keeps the operator's window: the content schedule would
  // otherwise put it back months ago.
  run(
    `INSERT INTO world_windows (world_id, opens_at, scheduled_at, changed_at, changed_by, reason)
     VALUES ('crossroads', ?, ?, 1, NULL, '')
     ON CONFLICT(world_id) DO UPDATE SET opens_at = excluded.opens_at, changed_at = 1`,
    Date.now() - 60_000,
    Date.now() - 60_000,
  );
  sweepNotices();
  sweepNotices();
  assert.equal(ofKind(first.charId, 'world_rotation').length, 1);
  assert.equal(ofKind(second.charId, 'world_rotation').length, 1);
});

test('a closed war tells the people who fought in it', () => {
  const fighter = seedCharacter();
  const bystander = seedCharacter();
  // A window that is open now. The suite can run after today's window closed,
  // so the war is opened by hand and then closed by the sweeper.
  ensureFactionWars();
  const war = all<{ id: string }>('SELECT id FROM faction_wars ORDER BY ends_at LIMIT 1')[0]!;
  run(
    "UPDATE faction_wars SET status = 'active', settled_at = NULL, winner_faction_id = NULL, starts_at = ?, ends_at = ? WHERE id = ?",
    Date.now() - 60_000,
    Date.now() + 60_000,
    war.id,
  );
  run(
    "INSERT INTO faction_war_contributions (war_id, char_id, faction_id, points, updated_at) VALUES (?, ?, 'order', 40, ?)",
    war.id,
    fighter.charId,
    NOW,
  );
  run('UPDATE faction_wars SET ends_at = ? WHERE id = ?', Date.now() - 1000, war.id);
  sweepFactionWars();

  assert.equal(ofKind(fighter.charId, 'faction_war_closed').length, 1);
  assert.equal(ofKind(bystander.charId, 'faction_war_closed').length, 0);
});

test('the board is the owner’s: an id from another character changes nothing', () => {
  const owner = seedCharacter();
  const other = seedCharacter();
  notify(owner.charId, 'world_rotation', { world: 'Crossroads' });
  const mine = noticesFor(owner.charId).notices[0]!;

  const refused = markNoticesRead(other.charId, { ids: [mine.id] });
  assert.equal(refused.updated, 0);
  assert.equal(noticesUnread(owner.charId), 1, 'the owner still has an unread row');

  const marked = markNoticesRead(owner.charId, { ids: [mine.id] });
  assert.equal(marked.updated, 1);
  assert.equal(marked.unread, 0);
  assert.equal(markNoticesRead(owner.charId, { ids: [mine.id] }).updated, 0, 'marking read twice changes nothing');
  assert.equal(markNoticesRead(owner.charId, { ids: ['no-such-notice'] }).updated, 0, 'an unknown id is no error');
  assert.equal(markNoticesRead(owner.charId, { all: true }).unread, 0);
});

test('a resolved invitation stops counting as unread', () => {
  const leader = seedCharacter();
  const target = seedCharacter();
  createParty(loadCharacterOrThrow(leader.charId));
  inviteToParty(loadCharacterOrThrow(leader.charId), target.name);
  assert.equal(noticesUnread(target.charId), 1);

  const invite = one<{ id: string }>('SELECT id FROM party_invites WHERE invitee_char_id = ?', target.charId)!;
  run('DELETE FROM party_invites WHERE id = ?', invite.id);

  // No write happened: the count asks whether the invitation is still there.
  assert.equal(noticesUnread(target.charId), 0);
  // The list settles the row the next time it is read.
  assert.equal(noticesFor(target.charId).notices[0]!.read, true);

  const guildLeader = seedCharacter(5000);
  const guest = seedCharacter();
  createGuild(loadCharacterOrThrow(guildLeader.charId), {
    name: `Guild B ${RUN}`,
    tag: `M${RUN_LETTERS.slice(0, 3)}`.toUpperCase(),
  });
  inviteToGuild(loadCharacterOrThrow(guildLeader.charId), guest.name);
  const guildInvite = one<{ id: string }>('SELECT id FROM guild_invites WHERE invitee_char_id = ?', guest.charId)!;
  resolveNotice(guest.charId, `guild-invite:${guildInvite.id}`);
  assert.equal(noticesUnread(guest.charId), 0);
});

test('the cap keeps 100 and removes the oldest read row first', () => {
  const owner = seedCharacter();
  // Rows are inserted directly: the writer prunes on every write, so a board
  // over its cap is the state a restored or hand-edited database can hold.
  const insert = (id: string, kind: string, readAt: number | null, createdAt: number): void => {
    run(
      `INSERT INTO notices (id, character_id, kind, title, body, action, dedupe_key, read_at, created_at)
       VALUES (?, ?, ?, 'Title', 'Body', NULL, ?, ?, ?)`,
      id,
      owner.charId,
      kind,
      id,
      readAt,
      createdAt,
    );
  };
  for (let index = 0; index < NOTICE_CAP; index += 1) {
    insert(`read-${RUN}-${index}`, 'achievement', Date.now() - 10_000, Date.now() - 10_000 + index);
  }
  for (let index = 0; index < 10; index += 1) {
    insert(`invite-${RUN}-${index}`, 'party_invite', null, Date.now() + index);
  }
  assert.equal(
    one<{ n: number }>('SELECT COUNT(*) AS n FROM notices WHERE character_id = ?', owner.charId)?.n,
    NOTICE_CAP + 10,
    'nothing is pruned until the cap is over',
  );

  pruneNotices(owner.charId);
  const board = noticesFor(owner.charId);
  assert.equal(board.notices.length, NOTICE_CAP);
  assert.equal(board.notices.filter((notice) => notice.kind === 'party_invite').length, 10);
  assert.equal(board.unread, 10, 'the read rows left first');
});

test('an unread invitation is kept even when the board is over its cap', () => {
  const owner = seedCharacter();
  notify(owner.charId, 'party_invite', { inviter: 'Host', members: 2, maxSize: 5 }, { dedupeKey: 'invite:only' });
  for (let index = 0; index < NOTICE_CAP + 5; index += 1) {
    notify(owner.charId, 'world_rotation', { world: 'Crossroads' }, { dedupeKey: `rotation:${index}` });
  }
  pruneNotices(owner.charId);
  const board = noticesFor(owner.charId);
  assert.equal(board.notices.length, NOTICE_CAP);
  assert.equal(board.notices.filter((notice) => notice.kind === 'party_invite' && !notice.read).length, 1);
});

test('a notice older than 30 days is gone', () => {
  const owner = seedCharacter();
  notify(owner.charId, 'world_rotation', { world: 'Crossroads' });
  const oldId = `old-${RUN}`;
  run(
    `INSERT INTO notices (id, character_id, kind, title, body, action, dedupe_key, read_at, created_at)
     VALUES (?, ?, 'world_rotation', 'A world opens', 'Crossroads is open to travel.', NULL, NULL, NULL, ?)`,
    oldId,
    owner.charId,
    Date.now() - NOTICE_TTL_MS - 1000,
  );
  pruneNotices(owner.charId);
  const rows = all<{ id: string }>('SELECT id FROM notices WHERE character_id = ?', owner.charId);
  assert.equal(
    rows.some((row) => row.id === oldId),
    false,
    'the old row is deleted',
  );
  assert.equal(rows.length, 1, 'the fresh row stays');
});


test('a block removes player-naming notices in both directions, and their keys can be written again after unblock', () => {
  const alice = seedCharacter();
  const brin = seedCharacter();
  const cass = seedCharacter();

  notify(
    alice.charId,
    'arena_result',
    { result: 'win', opponent: brin.name, delta: 12 },
    { dedupeKey: `arena-result:pair-${RUN}` },
  );
  notify(
    alice.charId,
    'party_invite',
    { inviter: brin.name, members: 1, maxSize: 5 },
    { dedupeKey: `party-invite:pair-${RUN}` },
  );
  notify(alice.charId, 'world_rotation', { world: 'Crossroads' }, { dedupeKey: `rotation:pair-${RUN}` });
  notify(
    brin.charId,
    'trade_settled',
    { partner: alice.name, gaveGold: 1, gotGold: 0, gaveItems: 0, gotItems: 1 },
    { dedupeKey: `trade:pair-${RUN}:${brin.charId}` },
  );
  notify(
    brin.charId,
    'market_sold',
    { item: 'Aether Dust', buyer: alice.name, price: 5, payout: 4 },
    { dedupeKey: `market-sold:pair-${RUN}` },
  );
  notify(
    cass.charId,
    'friend_request',
    { name: alice.name },
    { dedupeKey: `friend-request:pair-${RUN}` },
  );

  const beforeA = noticesFor(alice.charId);
  const beforeB = noticesFor(brin.charId);
  assert.equal(beforeA.total, 3);
  assert.equal(beforeA.unread, 2, 'the stale party invite is already read but still on the board');
  assert.equal(beforeB.unread, 2);
  const hiddenA = beforeA.notices.find((notice) => notice.kind === 'arena_result')!;
  const hiddenB = beforeB.notices.find((notice) => notice.kind === 'trade_settled')!;

  blockPlayer(alice.charId, brin.name);

  const afterA = noticesFor(alice.charId);
  assert.deepEqual(
    afterA.notices.map((notice) => notice.kind),
    ['world_rotation'],
    'only the world notice remains on the blocker board',
  );
  assert.equal(afterA.unread, 1);
  assert.equal(afterA.total, 1);
  assert.equal(noticesUnread(alice.charId), 1);
  assert.equal(afterA.notices.some((notice) => notice.id === hiddenA.id), false);

  const afterB = noticesFor(brin.charId);
  assert.equal(afterB.total, 0, 'the other direction is removed too');
  assert.equal(afterB.unread, 0);
  assert.equal(noticesUnread(brin.charId), 0);
  assert.equal(afterB.notices.some((notice) => notice.id === hiddenB.id), false);

  const cassBoard = noticesFor(cass.charId);
  assert.equal(cassBoard.total, 1, 'a third-party notice naming alice is unaffected');
  assert.equal(cassBoard.notices[0]!.kind, 'friend_request');

  const refused = markNoticesRead(alice.charId, { ids: [hiddenA.id] });
  const unknown = markNoticesRead(alice.charId, { ids: ['no-such-notice'] });
  assert.equal(refused.updated, 0, 'marking a hidden notice read is a no-op');
  assert.equal(unknown.updated, 0);
  assert.deepEqual(refused.notices.map((notice) => notice.id), afterA.notices.map((notice) => notice.id));
  assert.deepEqual(unknown.notices.map((notice) => notice.id), afterA.notices.map((notice) => notice.id));

  // While blocked, a new notice from either side is not written, even for the
  // kinds that now pass an actor.
  notify(
    brin.charId,
    'arena_result',
    { result: 'loss', opponent: alice.name, delta: -5 },
    { dedupeKey: `arena-result:blocked-${RUN}`, actorId: alice.charId },
  );
  notify(
    alice.charId,
    'trade_settled',
    { partner: brin.name, gaveGold: 0, gotGold: 0, gaveItems: 0, gotItems: 0 },
    { dedupeKey: `trade:blocked-${RUN}:${alice.charId}`, actorId: brin.charId },
  );
  assert.equal(noticesFor(brin.charId).total, 0);
  assert.equal(noticesFor(alice.charId).total, 1);

  unblockPlayer(alice.charId, brin.name);
  assert.equal(noticesFor(alice.charId).total, 1, 'a notice removed by the block does not come back');
  assert.equal(noticesFor(brin.charId).total, 0);

  // Deleting the row on block frees its dedupe key for a fresh notice later.
  notify(
    alice.charId,
    'arena_result',
    { result: 'loss', opponent: brin.name, delta: -4 },
    { dedupeKey: `arena-result:pair-${RUN}` },
  );
  assert.equal(noticesFor(alice.charId).total, 2, 'a fresh notice with the old key writes after unblocking');
});
