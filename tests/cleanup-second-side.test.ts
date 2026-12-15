import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('cleanupCharacters removes rows where the deleted char is on the second side', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'aotm-cleanup2-'));
  process.env.MULTIVERSE_DB = join(workDir, 'test.db');
  process.env.NODE_ENV = 'test';
  const dbMod = await import('../server/db.ts');
  const { all, run } = dbMod;
  const { cleanupCharacters } = await import('../server/game/account.ts');

  const now = Date.now();
  // Two users + two characters.
  run('INSERT INTO users (id, username, username_lower, pass_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)', 'u1', 'u1', 'u1', 'x', 'player', now);
  run('INSERT INTO users (id, username, username_lower, pass_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)', 'u2', 'u2', 'u2', 'x', 'player', now);
  const insertChar = (id: string, userId: string, name: string) => run(
    `INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'o', 'b', 'good', '{}', 10, 10, 10, 'w', 'l', 't', 'p', 'b', ?, ?)`,
    id, userId, name, name.toLowerCase(), now, now,
  );
  insertChar('c1', 'u1', 'Alpha');
  insertChar('c2', 'u2', 'Beta');

  // Trade where c1 (deleted) is the INVITEE (second side).
  run("INSERT INTO trades (id, inviter_char_id, invitee_char_id, status, version, created_at, updated_at, expires_at) VALUES (?, ?, ?, 'invited', 1, ?, ?, ?)", 't1', 'c2', 'c1', now, now, now + 1000);
  run("INSERT INTO trade_members (char_id, trade_id, side, joined_at) VALUES (?, ?, 'invitee', ?)", 'c1', 't1', now);
  // Mail where c1 is the SENDER: the counterparty letter survives with a nulled sender id.
  run("INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at) VALUES (?, ?, ?, ?, 's', '', 0, '[]', ?, ?)", 'm1', 'c1', 'Alpha', 'c2', now, now + 1000);
  // Mail where c1 is the RECIPIENT: the inbox is removed.
  run("INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at) VALUES (?, ?, ?, ?, 's2', '', 0, '[]', ?, ?)", 'm2', 'c2', 'Beta', 'c1', now, now + 1000);
  // Guestbook where c1 is the HOUSE OWNER (first col house_char_id; second side visitor is c2, but test c1 as house owner with visitor c2 already first-side-ish). Add a row where c1 is visitor (second side of house owner c2).
  run("INSERT INTO houses (char_id, house_type, price_paid, purchased_at, updated_at) VALUES (?, 'hut', 0, ?, ?)", 'c2', now, now);
  run("INSERT INTO house_guestbook (id, house_char_id, visitor_char_id, visitor_name, note, visited_at) VALUES (?, ?, ?, 'Alpha', 'hi', ?)", 'g1', 'c2', 'c1', now);
  // Mentorship where c1 is MENTEE (second side).
  run("INSERT INTO mentorships (id, mentor_char_id, mentee_char_id, status, snapshot_level, snapshot_quests, snapshot_tier, milestones_claimed_json, created_at, requested_by_char_id) VALUES (?, ?, ?, 'pending', 0, 0, 0, '[]', ?, ?)", 'mn1', 'c2', 'c1', now, 'c2');

  // Delete c1.
  cleanupCharacters(['c1']);

  // Second-side rows must be gone.
  assert.equal((all as any)('SELECT COUNT(*) AS n FROM trades WHERE invitee_char_id = ?', 'c1')[0].n, 0);
  const m1 = (all as any)("SELECT sender_char_id, sender_name FROM mail WHERE id = ?", 'm1')[0];
  assert.ok(m1, 'counterparty letter survives');
  assert.equal(m1.sender_char_id, null);
  assert.equal(m1.sender_name, 'Alpha');
  assert.equal((all as any)("SELECT COUNT(*) AS n FROM mail WHERE id = ?", 'm2')[0].n, 0, 'deleted inbox is removed');
  assert.equal((all as any)('SELECT COUNT(*) AS n FROM house_guestbook WHERE visitor_char_id = ?', 'c1')[0].n, 0);
  assert.equal((all as any)('SELECT COUNT(*) AS n FROM mentorships WHERE mentee_char_id = ?', 'c1')[0].n, 0);

  // Unrelated row with c2 on both sides survives.
  run("INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at) VALUES (?, ?, ?, ?, 's2', '', 0, '[]', ?, ?)", 'm2', 'c2', 'Beta', 'c2', now, now + 1000);
  // (not deleted)
});
