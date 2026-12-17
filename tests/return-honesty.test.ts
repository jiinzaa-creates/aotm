import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { loadCharacterOrThrow } from '../server/game/character.ts';
import { noticesUnread } from '../server/notices.ts';
import { mailUnread } from '../server/game/mail.ts';
import { passSeasonId } from '../server/content/pass.ts';
import { PASS_SEASON } from '../server/content/pass.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const RUN = Math.random().toString(36).slice(2, 8);
let seq = 0;

function seedCharacter(): { userId: string; charId: string } {
  seq += 1;
  const userId = `u-return-${RUN}-${seq}`;
  const charId = `c-return-${RUN}-${seq}`;
  const name = `Return${RUN}${seq}`;
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', userId, name, name.toLowerCase(), 'scrypt$test', NOW);
  run(`INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen) VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}', 100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`, charId, userId, name, name.toLowerCase(), NOW, NOW);
  return { userId, charId };
}

test('an expired notice does not count in the badge, even before the board is opened', () => {
  const { charId } = seedCharacter();
  run('INSERT INTO notices (id, character_id, kind, title, body, action, dedupe_key, read_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?)', `n-${RUN}`, charId, 'world_rotation', 'Old world', 'Body', NOW - 31 * 86_400_000);
  assert.equal(noticesUnread(charId, NOW), 0);
});

test('an expired letter does not count in the badge once a clock is supplied', () => {
  const { charId } = seedCharacter();
  const other = seedCharacter();
  run('INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at, read_at, claimed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)', `m-${RUN}`, other.charId, 'Sender', charId, 'Old letter', 'Body', 0, '[]', NOW - 40 * 86_400_000, NOW - 1);
  assert.equal(mailUnread(charId, NOW), 0);
});

test('the season id changes with the clock, not with stored progress', () => {
  assert.equal(passSeasonId(PASS_SEASON.epoch), 's1');
  assert.equal(passSeasonId(PASS_SEASON.epoch + 28 * 86_400_000), 's2');
});

test('the arena warns that two missed rounds forfeit a live bout', () => {
  const source = readFileSync('web/src/panels/Arena.tsx', 'utf8');
  assert.match(source, /miss two rounds in a row and you forfeit the bout/);
});

test('the pass panel says an unclaimed reward ends with the season', () => {
  const source = readFileSync('web/src/panels/Pass.tsx', 'utf8');
  assert.match(source, /an unclaimed reward does not carry into the next season/);
  assert.match(source, /season\s+points start again at zero when the next season opens/);
});

test('the trade panel states the invitation expiry in minutes', () => {
  const source = readFileSync('web/src/panels/Trade.tsx', 'utf8');
  assert.match(source, /invitation expires in five/);
});

test('the character panel states the companion caps reset on the UTC day', () => {
  const source = readFileSync('web/src/panels/Character.tsx', 'utf8');
  assert.match(source, /meal\(s\) left today \(UTC\)/);
  assert.match(source, /kills .* today \(UTC\)/);
});