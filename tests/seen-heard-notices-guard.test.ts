import test from 'node:test';
import assert from 'node:assert/strict';
import { all, one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { blockPlayer } from '../server/game/blocks.ts';
import { notify, noticesFor, noticesUnread } from '../server/notices.ts';
import { renameCharacter } from '../server/game/rename.ts';

const NOW = Date.UTC(2026, 6, 1, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seed(): { charId: string; name: string } {
  seq += 1;
  const userId = `u-seen-${RUN}-${seq}`;
  const charId = `c-seen-${RUN}-${seq}`;
  const name = `Seen${RUN}${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
  run(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', 0, ?, ?)`,
    charId,
    userId,
    name,
    name.toLowerCase(),
    NOW,
    NOW,
  );
  return { charId, name };
}

test('a renamed blocker still clears player-naming notices on block', () => {
  const alice = seed();
  const brin = seed();
  // Notice written before Brin renames.
  notify(alice.charId, 'arena_result', { result: 'win', opponent: brin.name, delta: 5 }, { dedupeKey: `arena:seen-${RUN}` });
  assert.equal(noticesUnread(alice.charId), 1);

  renameCharacter(loadCharacterOrThrow(brin.charId), 'Brin Renamed', NOW + 1000);

  blockPlayer(alice.charId, 'Brin Renamed');
  assert.equal(noticesFor(alice.charId).total, 0, 'the notice naming the former name is gone');
  assert.equal(noticesUnread(alice.charId), 0);
});

test('notices unread does not count a notice naming a blocked peer', () => {
  const owner = seed();
  const peer = seed();
  notify(owner.charId, 'world_rotation', { world: 'Crossroads' }, { dedupeKey: `rot:seen-${RUN}` });
  notify(owner.charId, 'arena_result', { result: 'win', opponent: peer.name, delta: 3 }, { dedupeKey: `arena2:seen-${RUN}` });
  // Block after the notice exists.
  blockPlayer(owner.charId, peer.name);
  assert.equal(noticesUnread(owner.charId), 1, 'only the world notice counts');
});
