import test from 'node:test';
import assert from 'node:assert/strict';
import { run, one } from '../server/db.ts';
import { cleanupCharacters } from '../server/game/account.ts';

const RUN = Math.random().toString(36).replace(/[^a-z]/g, '').padEnd(5, 'x').slice(0, 5);
const NOW = Date.now();

test('cleanupCharacters removes guild expedition rows keyed to the character', () => {
  const charId = `char-${RUN}`;
  const leaderId = `leader-${RUN}`;
  const guildId = `guild-${RUN}`;
  const expeditionId = `exp-${RUN}`;

  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', leaderId, `leader${RUN}`, `leader${RUN}`.toLowerCase(), 'scrypt$test', NOW);
  run(`INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen) VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}', 100,100,100,'crossroads','crossroads.plaza','gifted','sturdy','common',0,?,?)`, leaderId, leaderId, `Leader ${RUN}`, `leader ${RUN}`.toLowerCase(), NOW, NOW);
  run('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)', charId, `member${RUN}`, `member${RUN}`.toLowerCase(), 'scrypt$test', NOW);
  run(`INSERT INTO characters (id, user_id, name, name_lower, species, origin, background, alignment, attr_json, hp, energy, stamina, world_id, location_id, talent, physique, bloodline, gold, created_at, last_seen) VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}', 100,100,100,'crossroads','crossroads.plaza','gifted','sturdy','common',0,?,?)`, charId, charId, `Member ${RUN}`, `member ${RUN}`.toLowerCase(), NOW, NOW);

  run(`INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp, member_limit, created_at, updated_at) VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 20, ?, ?)`, guildId, `Guild ${RUN}`, `guild ${RUN}`.toLowerCase(), 'G' + RUN.slice(0, 2).toUpperCase(), 'g' + RUN.slice(0, 2).toLowerCase(), leaderId, NOW, NOW);
  run('INSERT INTO guild_members (guild_id, char_id, rank, joined_at) VALUES (?, ?, ?, ?)', guildId, charId, 'member', NOW);
  run(`INSERT INTO guild_expeditions (id, guild_id, expedition_key, period_start, target, progress, stage, status, settled_at, created_at) VALUES (?, ?, ?, ?, ?, 0, 0, 'active', NULL, ?)`, expeditionId, guildId, 'expedition-test', 1000, 100, NOW);
  run('INSERT INTO guild_expedition_contributions (expedition_id, char_id, points, overflow_points, first_at, last_at) VALUES (?, ?, ?, 0, ?, ?)', expeditionId, charId, 10, NOW, NOW);
  run('INSERT INTO guild_expedition_payouts (expedition_id, char_id, gold, items_json, paid_at) VALUES (?, ?, ?, ?, ?)', expeditionId, charId, 5, '[]', NOW);
  run('INSERT INTO guild_expedition_daily (expedition_id, char_id, day, points) VALUES (?, ?, ?, ?)', expeditionId, charId, '2026-01-01', 10);

  cleanupCharacters([charId]);

  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_expedition_contributions WHERE char_id = ?', charId)?.n ?? 0, 0);
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_expedition_payouts WHERE char_id = ?', charId)?.n ?? 0, 0);
  assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM guild_expedition_daily WHERE char_id = ?', charId)?.n ?? 0, 0);
});
