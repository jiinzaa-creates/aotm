/**
 * The avatar view: one public look per character, used everywhere a player is
 * shown. These tests run against the throwaway database from `scripts/test.mjs`
 * and check the boundary that matters — a stranger's row carries the species
 * palette, the equipped cosmetics and the titles, and nothing that belongs to
 * the account behind it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../server/db.ts';
import { COSMETIC_BY_ID } from '../server/content/cosmetics.ts';
import { SPECIES_BY_ID } from '../server/content/species.ts';
import { seasonIdFor } from '../server/content/arena.ts';
import { avatarFor, avatarsFor } from '../server/game/avatar.ts';
import { buyCosmetic, equipCosmetic, unequipCosmetic } from '../server/game/cosmetics.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { friendsView } from '../server/game/friends.ts';
import { createParty, joinParty, partyView } from '../server/game/party.ts';
import { guildForChar } from '../server/game/guild.ts';
import { leaderboards, profileByName } from '../server/game/social.ts';
import { arenaLadder, arenaView } from '../server/game/arena.ts';

const NOW = Date.now();
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(gold = 10_000): { userId: string; charId: string; name: string } {
  seq += 1;
  const user = `u-avatar-${RUN}-${seq}`;
  const charId = `c-avatar-${RUN}-${seq}`;
  const name = `Avatar ${RUN} ${seq}`;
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
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
    charId,
    user,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  run('UPDATE characters SET gold = ? WHERE id = ?', gold, charId);
  return { userId: user, charId, name };
}

function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) => [key, ...keysDeep(inner)]);
  }
  return [];
}

test('a character with nothing equipped still gets a full avatar', () => {
  const { charId, name } = seedCharacter();
  const avatar = avatarFor(charId);
  assert.ok(avatar);
  assert.equal(avatar.characterId, charId);
  assert.equal(avatar.name, name);
  assert.equal(avatar.level, 1);
  assert.equal(avatar.speciesId, 'human');
  assert.equal(avatar.speciesName, SPECIES_BY_ID.get('human')!.name);
  assert.deepEqual(avatar.speciesPalette, SPECIES_BY_ID.get('human')!.palette);
  assert.deepEqual(avatar.titles, []);
  assert.deepEqual(avatar.equipped, []);
});

test('an unknown character has no avatar, and an empty list is cheap', () => {
  assert.equal(avatarFor('nobody-at-all'), null);
  assert.equal(avatarsFor([]).size, 0);
  const { charId } = seedCharacter();
  assert.equal(avatarsFor([charId, 'nobody-at-all']).size, 1);
});

test('a bought and equipped cosmetic appears on the avatar, and leaves when removed', () => {
  const { charId } = seedCharacter();
  const outfit = COSMETIC_BY_ID.get('tidecaller-robes')!;
  const aura = COSMETIC_BY_ID.get('frost-bloom')!;

  buyCosmetic(charId, outfit.id);
  buyCosmetic(charId, aura.id);
  equipCosmetic(charId, outfit.id);
  equipCosmetic(charId, aura.id);

  const worn = avatarFor(charId)!;
  assert.deepEqual(
    worn.equipped.map((piece) => piece.id),
    [outfit.id, aura.id],
    'slot order: outfit before aura',
  );
  assert.deepEqual(worn.equipped[0]!.colors, outfit.colors);
  assert.equal(worn.equipped[0]!.rarity, outfit.rarity);
  assert.equal(worn.equipped[0]!.name, outfit.name);

  unequipCosmetic(charId, 'outfit');
  const after = avatarFor(charId)!;
  assert.deepEqual(
    after.equipped.map((piece) => piece.id),
    [aura.id],
  );
});

test('titles come through, capped at the three the sheet prints', () => {
  const { charId } = seedCharacter();
  run('UPDATE characters SET titles_json = ? WHERE id = ?', JSON.stringify(['One', 'Two', 'Three', 'Four']), charId);
  assert.deepEqual(avatarFor(charId)!.titles, ['One', 'Two', 'Three']);
  run('UPDATE characters SET titles_json = ? WHERE id = ?', 'not json', charId);
  assert.deepEqual(avatarFor(charId)!.titles, []);
});

test('the friends view carries an avatar for every friend and every request', () => {
  const a = seedCharacter();
  const b = seedCharacter();
  const c = seedCharacter();
  run(
    "INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at, responded_at) VALUES (?, ?, ?, 'accepted', ?, ?)",
    `f-accepted-${RUN}`,

    a.charId,
    b.charId,
    NOW,
    NOW,
  );
  run(
    "INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
    `f-pending-${RUN}`,

    c.charId,
    b.charId,
    NOW,
  );

  const view = friendsView(loadCharacterOrThrow(b.charId));
  assert.equal(view.friends.length, 1);
  assert.equal(view.incoming.length, 1);
  assert.equal(view.friends[0]!.avatar.characterId, a.charId);
  assert.equal(view.friends[0]!.avatar.name, a.name);
  assert.equal(view.incoming[0]!.avatar.characterId, c.charId);
});

test('the party view carries an avatar for every member', () => {
  const a = seedCharacter();
  const b = seedCharacter();
  const party = createParty(loadCharacterOrThrow(a.charId));
  joinParty(loadCharacterOrThrow(b.charId), party.id);

  const view = partyView(party.id)!;
  assert.equal(view.members.length, 2);
  for (const member of view.members) {
    assert.equal(member.avatar.characterId, member.charId);
    assert.equal(member.avatar.name, member.name);
  }
});

test('the guild roster carries an avatar for every member', () => {
  const a = seedCharacter();
  const b = seedCharacter();
  run(
    `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`,
    `g-avatar-${RUN}`,
    `Avatar Guild ${RUN}`,
    `avatar guild ${RUN}`,
    `A${RUN.slice(0, 2)}`,
    `a${RUN.slice(0, 2)}`,
    a.charId,
    NOW,
    NOW,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'officer', ?)",
    `g-avatar-${RUN}`,
    a.charId,
    NOW,
  );
  run(
    "INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, 'member', ?)",
    `g-avatar-${RUN}`,
    b.charId,
    NOW,
  );

  const view = guildForChar(a.charId)!;
  assert.equal(view.members.length, 2);
  for (const member of view.members) {
    assert.equal(member.avatar.characterId, member.charId);
  }
});

test('rankings rows and profiles carry the avatar, without gold or account ids', () => {
  const a = seedCharacter();
  run('UPDATE characters SET power = 9001 WHERE id = ?', a.charId);

  const boards = leaderboards();
  const row = boards.power.find((entry) => entry.name === a.name)!;
  assert.equal(row.avatar.characterId, a.charId);

  const profile = profileByName(a.name);
  assert.equal(profile.avatar.characterId, a.charId);
  assert.deepEqual(profile.avatar.speciesPalette, avatarFor(a.charId)!.speciesPalette);

  const keys = keysDeep(row.avatar);
  for (const banned of ['gold', 'userId', 'user_id', 'price', 'owned', 'accountId']) {
    assert.ok(!keys.includes(banned), `avatar payload must not carry ${banned}`);
  }
});

test('the arena ladder carries an avatar for every rated fighter', () => {
  const a = seedCharacter();
  run(
    `INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at)
     VALUES (?, ?, 1200, 1200, 3, 1, 1, 4, ?)`,
    a.charId,
    seasonIdFor(NOW),
    NOW,
  );

  const ladder = arenaLadder();
  const row = ladder.find((entry) => entry.name === a.name)!;
  assert.equal(row.avatar.characterId, a.charId);
  assert.deepEqual(row.avatar.speciesPalette, avatarFor(a.charId)!.speciesPalette);

  const view = arenaView(loadCharacterOrThrow(a.charId));
  assert.equal(view.ladder.find((entry) => entry.name === a.name)?.avatar.characterId, a.charId);
});
