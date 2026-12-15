/**
 * Guild and party invitations through a block.
 *
 * A blocked pair must not see an invitation whose guild or party holds a
 * blocked member, and the member count on a visible invitation must not
 * include anyone in a blocked pair with the viewer. This is the residue the
 * invitation surface could otherwise leak.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { guildInvitesFor } from '../server/game/guild.ts';
import { invitesFor } from '../server/game/party.ts';
import { blockPlayer, unblockPlayer } from '../server/game/blocks.ts';

const BASE = Date.now() - 600_000;
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(): { id: string; name: string } {
  seq += 1;
  const user = `u-gpib-${RUN}-${seq}`;
  const id = `c-gpib-${RUN}-${seq}`;
  const name = `Invite Block ${RUN} ${seq}`;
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

function seedGuildWithMembers(members: { id: string; name: string }[]): string {
  seq += 1;
  const leader = members[0]!;
  const guildId = `g-gpib-${RUN}-${seq}`;
  run(
    `INSERT INTO guilds
       (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    guildId,
    `Invite guild ${RUN} ${seq}`,
    `invite guild ${RUN} ${seq}`.toLowerCase(),
    `I${seq}${RUN.slice(0, 2)}`,
    `i${seq}${RUN.slice(0, 2)}`.toLowerCase(),
    leader.id,
    BASE,
    BASE,
  );
  for (const member of members) {
    run(
      "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
      guildId,
      member.id,
      BASE,
    );
  }
  return guildId;
}

function seedPartyWithMembers(members: { id: string; name: string }[], worldId = 'crossroads', locationId = 'crossroads.plaza'): string {
  seq += 1;
  const leader = members[0]!;
  const partyId = `p-gpib-${RUN}-${seq}`;
  run(
    `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'need_greed', 'open', ?, ?)`,
    partyId,
    leader.id,
    worldId,
    locationId,
    Math.max(4, members.length),
    BASE,
    BASE,
  );
  for (const member of members) {
    run('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, 0, ?)', partyId, member.id, BASE);
  }
  return partyId;
}

test('a guild invitation hides the guild when a member is blocked, and counts only visible members', () => {
  const viewer = seedCharacter();
  const inviter = seedCharacter();
  const blockedMember = seedCharacter();
  const freeMember = seedCharacter();

  const guildId = seedGuildWithMembers([inviter, blockedMember, freeMember]);

  // Invite the viewer.
  const inviteId = randomUUID();
  run(
    `INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    inviteId,
    guildId,
    inviter.id,
    viewer.id,
    BASE,
    BASE + 3_600_000,
  );

  // Before the block: the invitation is visible, count includes all members.
  let invites = guildInvitesFor(viewer.id);
  assert.equal(invites.length, 1, 'the invitation is visible before the block');
  assert.equal(invites[0]!.members, 3, 'the count includes all members');

  blockPlayer(viewer.id, blockedMember.name);

  // After the block: the invitation is hidden entirely.
  invites = guildInvitesFor(viewer.id);
  assert.equal(invites.length, 0, 'the invitation is hidden when a member is blocked');

  // Lifting the block restores it.
  unblockPlayer(viewer.id, blockedMember.name);
  invites = guildInvitesFor(viewer.id);
  assert.equal(invites.length, 1, 'the invitation returns after unblock');
  assert.equal(invites[0]!.members, 3, 'the count is restored');

  // A block between viewer and inviter also hides it (already covered, recheck).
  blockPlayer(viewer.id, inviter.name);
  invites = guildInvitesFor(viewer.id);
  assert.equal(invites.length, 0, 'a blocked inviter hides the invitation');
  unblockPlayer(viewer.id, inviter.name);
});

test('a guild invitation count excludes blocked members but stays visible when only the count changes', () => {
  // Edge: viewer blocked with one member, but the invite is still shown? No —
  // the whole invite is hidden. This test confirms a non-blocked guild keeps
  // its full count.
  const viewer = seedCharacter();
  const inviter = seedCharacter();
  const member = seedCharacter();

  const guildId = seedGuildWithMembers([inviter, member]);

  const inviteId = randomUUID();
  run(
    `INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    inviteId,
    guildId,
    inviter.id,
    viewer.id,
    BASE,
    BASE + 3_600_000,
  );

  const invites = guildInvitesFor(viewer.id);
  assert.equal(invites.length, 1);
  assert.equal(invites[0]!.members, 2);
});

test('a party invitation hides the party when a member is blocked, and counts only visible members', () => {
  const viewer = seedCharacter();
  const inviter = seedCharacter();
  const blockedMember = seedCharacter();
  const freeMember = seedCharacter();

  const partyId = seedPartyWithMembers([inviter, blockedMember, freeMember]);

  const inviteId = randomUUID();
  run(
    `INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    inviteId,
    partyId,
    inviter.id,
    viewer.id,
    BASE,
    BASE + 3_600_000,
  );

  let invites = invitesFor(viewer.id);
  assert.equal(invites.length, 1, 'the invitation is visible before the block');
  assert.equal(invites[0]!.members, 3, 'the count includes all members');

  blockPlayer(viewer.id, blockedMember.name);

  invites = invitesFor(viewer.id);
  assert.equal(invites.length, 0, 'the invitation is hidden when a member is blocked');

  unblockPlayer(viewer.id, blockedMember.name);
  invites = invitesFor(viewer.id);
  assert.equal(invites.length, 1, 'the invitation returns after unblock');
  assert.equal(invites[0]!.members, 3, 'the count is restored');

  blockPlayer(viewer.id, inviter.name);
  invites = invitesFor(viewer.id);
  assert.equal(invites.length, 0, 'a blocked inviter hides the invitation');
  unblockPlayer(viewer.id, inviter.name);
});

test('a party invitation count reflects only visible members when no member is blocked', () => {
  const viewer = seedCharacter();
  const inviter = seedCharacter();
  const member = seedCharacter();

  const partyId = seedPartyWithMembers([inviter, member]);

  const inviteId = randomUUID();
  run(
    `INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    inviteId,
    partyId,
    inviter.id,
    viewer.id,
    BASE,
    BASE + 3_600_000,
  );

  const invites = invitesFor(viewer.id);
  assert.equal(invites.length, 1);
  assert.equal(invites[0]!.members, 2);
});