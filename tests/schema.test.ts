/**
 * Schema tests for the Milestone 3 data model: guilds, parties, friendships,
 * mail, the player ledger, world events, achievements and leaderboards.
 *
 * These tests treat the database as the last line of defence. Gameplay code is
 * not written yet, so every ownership rule (who dies with whom), uniqueness rule
 * ("one guild per character"), range rule, capacity rule and append-only
 * guarantee is proven here against a real SQLite database built by the real
 * migrations.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations, migrationStatus, rollbackMigration } from '../server/migrate.ts';

const NOW = 1_760_000_000_000;

function fresh(): DatabaseSync {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  db.exec('PRAGMA foreign_keys = ON');
  applyMigrations(db);
  return db;
}

function tableNames(db: DatabaseSync): string[] {
  return (
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]
  ).map((row) => row.name);
}

function names(db: DatabaseSync, type: 'index' | 'trigger'): string[] {
  return (
    db
      .prepare(`SELECT name FROM sqlite_master WHERE type = '${type}' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all() as { name: string }[]
  ).map((row) => row.name);
}

function seedCharacter(db: DatabaseSync, id: string, name: string): string {
  db.prepare('INSERT INTO users (id, username, username_lower, pass_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
    `u-${id}`,
    name,
    name.toLowerCase(),
    'scrypt$test',
    NOW,
  );
  db.prepare(
    `INSERT INTO characters
       (id, user_id, name, name_lower, species, origin, background, alignment, attr_json,
        hp, energy, stamina, world_id, location_id, talent, physique, bloodline, created_at, last_seen)
     VALUES (?, ?, ?, ?, 'human', 'crossroads', 'wanderer', 'neutral', '{}',
             100, 100, 100, 'crossroads', 'crossroads.plaza', 'gifted', 'sturdy', 'common', ?, ?)`,
  ).run(id, `u-${id}`, name, name.toLowerCase(), NOW, NOW);
  return id;
}

function seedGuild(db: DatabaseSync, id: string, leader: string, overrides: Record<string, number> = {}): void {
  db.prepare(
    `INSERT INTO guilds (id, name, name_lower, tag, tag_lower, motto, leader_char_id, treasury, xp,
                         member_limit, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, 0, ?, ?, ?)`,
  ).run(
    id,
    `Guild ${id}`,
    `guild ${id}`,
    id.toUpperCase().slice(0, 4),
    `tag ${id}`,
    leader,
    overrides.treasury ?? 0,
    overrides.memberLimit ?? 20,
    NOW,
    NOW,
  );
  joinGuild(db, id, leader, 'officer');
}

function joinGuild(db: DatabaseSync, guildId: string, charId: string, rank = 'member'): void {
  db.prepare(
    'INSERT INTO guild_members (guild_id, char_id, rank, contributed_gold, contributed_xp, joined_at) VALUES (?, ?, ?, 0, 0, ?)',
  ).run(guildId, charId, rank, NOW);
}

function seedParty(db: DatabaseSync, id: string, leader: string, maxSize = 4): void {
  db.prepare(
    `INSERT INTO parties (id, leader_char_id, world_id, location_id, max_size, loot_rule, status, created_at, updated_at)
     VALUES (?, ?, 'crossroads', 'crossroads.plaza', ?, 'need_greed', 'open', ?, ?)`,
  ).run(id, leader, maxSize, NOW, NOW);
  joinParty(db, id, leader);
}

function joinParty(db: DatabaseSync, partyId: string, charId: string, ready = 0): void {
  db.prepare('INSERT INTO party_members (party_id, char_id, ready, joined_at) VALUES (?, ?, ?, ?)').run(
    partyId,
    charId,
    ready,
    NOW,
  );
}

/* ------------------------------------------------------------ apply / status --- */

test('the milestone 3 migrations apply in order and build the full data model', () => {
  const db = fresh();

  const status = migrationStatus(db);
  assert.deepEqual(
    status.applied.map((row) => row.version),
    [
      '0001',
      '0002',
      '0003',
      '0004',
      '0005',
      '0006',
      '0007',
      '0008',
      '0009',
      '0010',
      '0011',
      '0012',
      '0013',
      '0014',
      '0015',
      '0016',
      '0017',
      '0018',
      '0019',
      '0020',
      '0021',
      '0022',
      '0023',
      '0024',
      '0025',
      '0026',
      '0027',
      '0028',
      '0029',
      '0030',
      '0031',
      '0032',
      '0033',
      '0034',
      '0035',
      '0036',
      '0037',
      '0038',
      '0039',
      '0040',
      '0041',
      '0042',
      '0043',
      '0044',
      '0045',
      '0046',
      '0047',
      '0048',
      '0049',
      '0050',
      '0051',
      '0052',
      '0053',
      '0054',
      '0055',
      '0056',
      '0057',
      '0058',
      '0059',
    ],
  );
  assert.equal(status.current, '0059');
  assert.equal(status.upToDate, true);
  assert.deepEqual(status.pending, []);

  const tables = tableNames(db);
  for (const expected of [
    'telemetry_event',
    'season_progress',
    'season_claim',
    'houses',
    'house_furniture_owned',
    'house_furniture_placed',
    'house_storage',
    'house_guestbook',
    'character_dialogue_visits',
    'character_dialogue_state',
    'character_daily',
    'character_achievements',
    'character_goals',
    'character_reward_grant',
    'character_access',
    'wardrobe_override',
    'character_customization',
    'character_recipes',
    'character_keepsakes',
    'bounty_progress',
    'world_windows',
    'guilds',
    'guild_members',
    'parties',
    'party_members',
    'friendships',
    'mail',
    'player_transactions',
    'world_events',
    'achievements',
    'leaderboards',
    'leaderboard_entries',
    'party_invites',
    'party_encounters',
    'party_encounter_participants',
    'loot_rolls',
    'loot_roll_eligible',
    'loot_roll_votes',
    'guild_invites',
    'guild_bank',
    'guild_bank_log',
    'guild_missions',
    'guild_upgrades',
    'guild_expeditions',
    'guild_expedition_contributions',
    'guild_expedition_payouts',
    'guild_expedition_daily',
    'pvp_ratings',
    'pvp_defense_teams',
    'pvp_matches',
    'pvp_actions',
    'pvp_pair_history',
    'pvp_payouts',
    'raid_lockouts',
    'content_tuning',
    'live_events',
    'character_companions',
    'mentorships',
    'character_loadouts',
    'account_notes_seen',
  ]) {
    assert.ok(tables.includes(expected), `missing table ${expected}`);
  }

  // Every index the three migrations create, not a sample of them.
  const indexes = names(db, 'index');
  for (const expected of [
    'idx_guilds_xp',
    'idx_guild_members_one_guild',
    'idx_guild_members_rank',
    'idx_parties_world',
    'idx_party_members_one_party',
    'idx_party_members_party',
    'idx_friendships_pair',
    'idx_friendships_addressee',
    'idx_friendships_requester',
    'idx_mail_recipient',
    'idx_mail_unread',
    'idx_mail_unclaimed',
    'idx_mail_sender',
    'idx_bounty_progress_board',
    'idx_player_transactions_char',
    'idx_player_transactions_ref',
    'idx_player_transactions_kind',
    'idx_world_events_window',
    'idx_world_events_world',
    'idx_world_events_key',
    'idx_world_events_one_active',
    'idx_achievements_one_per_character',
    'idx_achievements_unlocked',
    'idx_achievements_definition',
    'idx_leaderboards_identity',
    'idx_leaderboard_entries_rank',
    'idx_leaderboard_entries_score',
    'idx_party_invites_pair',
    'idx_party_invites_invitee',
    'idx_party_encounters_location',
    'idx_party_participants_one_fight',
    'idx_loot_rolls_party',
    'idx_loot_rolls_encounter',
    'idx_guild_invites_invitee',
    'idx_guild_bank_guild',
    'idx_guild_bank_log_guild',
    'idx_guild_missions_guild',
    'idx_guild_expeditions_guild',
    'idx_pvp_ratings_season',
    'idx_pvp_defense_rating',
    'idx_pvp_matches_attacker',
    'idx_pvp_matches_defender',
    'idx_pvp_matches_season',
    'idx_pvp_one_active_attacker',
    'idx_pvp_one_active_defender',
    'idx_party_encounters_raid',
    'idx_raid_lockouts_period',
    'idx_raid_lockouts_char',
    'idx_content_tuning_updated',
    'idx_live_events_window',
    'idx_live_events_open',
    'idx_boss_damage_world',
    'idx_house_guestbook_house',
    'idx_world_windows_opens',
    'idx_character_recipes_char',
    'idx_mentorships_mentee_open',
    'idx_mentorships_pair_open',
    'idx_mentorships_mentor_status',
    'idx_mentorships_mentee_status',
    'idx_character_loadouts_position',
    'idx_character_loadouts_char',
    'idx_character_name_history_name',
    'idx_chat_scope',
  ]) {
    assert.ok(indexes.includes(expected), `missing index ${expected}`);
  }

  for (const expected of [
    'trg_guild_members_capacity',
    'trg_party_members_capacity',
    'trg_player_transactions_append_only',
    'trg_characters_state_guard_insert',
    'trg_characters_state_guard_update',
  ]) {
    assert.ok(names(db, 'trigger').includes(expected), `missing trigger ${expected}`);
  }

  const version = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string };
  assert.equal(version.value, '59');
  // The streak grace, the freezes, the bank and the welcome bundle live beside
  // the streak they belong to; the age attestation is one stamp on the account.
  const dailyColumns = (db.prepare("SELECT name FROM pragma_table_info('character_daily')").all() as { name: string }[])
    .map((column) => column.name)
    .sort();
  assert.deepEqual(dailyColumns, [
    'banked',
    'character_id',
    'freezes',
    'grace_used_day',
    'last_day',
    'streak',
    'updated_at',
    'welcome_bundle_day',
  ]);
  const ageColumn = db.prepare("SELECT name FROM pragma_table_info('users') WHERE name = 'age_confirmed_at'").get() as
    { name: string } | undefined;
  assert.equal(ageColumn?.name, 'age_confirmed_at', 'the account records the attestation, not a birth date');
  const windowColumns = (db.prepare("SELECT name FROM pragma_table_info('world_windows')").all() as { name: string }[])
    .map((column) => column.name)
    .sort();
  assert.deepEqual(windowColumns, ['changed_at', 'changed_by', 'opens_at', 'reason', 'scheduled_at', 'world_id']);
  const bossWorld = db.prepare("SELECT name FROM pragma_table_info('boss_damage') WHERE name = 'world_id'").get() as
    { name: string } | undefined;
  assert.equal(bossWorld?.name, 'world_id', 'a contribution records the world that struck');
  const role = db.prepare("SELECT dflt_value FROM pragma_table_info('users') WHERE name = 'role'").get() as {
    dflt_value: string;
  };
  assert.equal(role.dflt_value, "'player'");
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);

  // The war channel arrived with 0012 and quest gold with 0013: the schedule
  // accepts both and still refuses a kind that no reward path understands.
  const event = db.prepare(
    `INSERT INTO live_events (id, kind, label, multiplier, starts_at, ends_at, created_at)
     VALUES (?, ?, 'Boost', 2, ?, ?, ?)`,
  );
  event.run('ev-war', 'war', NOW, NOW + 60_000, NOW);
  event.run('ev-quest', 'quest', NOW, NOW + 60_000, NOW);
  assert.throws(
    () => event.run('ev-loot', 'loot', NOW, NOW + 60_000, NOW),
    /CHECK constraint failed/,
    'only the five reward channels exist',
  );
  // Telemetry is append-only and bounded: an unknown long name or an oversized
  // property bag is refused by the table, not only by the writer.
  const telemetry = db.prepare(
    'INSERT INTO telemetry_event (at, name, char_ref, user_ref, props_json) VALUES (?, ?, NULL, NULL, ?)',
  );
  telemetry.run(NOW, 'account_created', '{}');
  assert.throws(() => telemetry.run(NOW, 'x'.repeat(40), '{}'), /CHECK constraint failed/);
  assert.throws(
    () => telemetry.run(NOW, 'account_created', `{"note":"${'x'.repeat(600)}"}`),
    /CHECK constraint failed/,
  );
  db.close();
});

test('re-running the migrations changes nothing', () => {
  const db = fresh();
  const again = applyMigrations(db);
  assert.deepEqual(again.applied, []);
  assert.deepEqual(again.adopted, []);
  assert.equal(migrationStatus(db).current, '0059');
  db.close();
});

/* ------------------------------------------------------------- content tools --- */

test('content tuning stores one validated numeric override per field and cascades actor metadata', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 'u-c1'").run();
  const role = db.prepare("SELECT role FROM users WHERE id = 'u-c1'").get() as { role: string };
  assert.equal(role.role, 'admin');
  assert.throws(() => db.prepare("UPDATE users SET role = 'god' WHERE id = 'u-c1'").run(), /CHECK constraint failed/);

  db.prepare(
    `INSERT INTO content_tuning (kind, content_id, field, value_json, updated_by, updated_at)
     VALUES ('enemy', 'training-construct', 'hp', '120', 'u-c1', ?)`,
  ).run(NOW);
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO content_tuning (kind, content_id, field, value_json, updated_by, updated_at)
           VALUES ('enemy', 'training-construct', 'hp', '130', 'u-c1', ?)`,
        )
        .run(NOW),
    /UNIQUE constraint failed/,
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO content_tuning (kind, content_id, field, value_json, updated_by, updated_at)
           VALUES ('enemy', 'training-construct', 'attack', 'not-json', 'u-c1', ?)`,
        )
        .run(NOW),
    /CHECK constraint failed/,
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO content_tuning (kind, content_id, field, value_json, updated_by, updated_at)
           VALUES ('pet', 'training-construct', 'hp', '120', 'u-c1', ?)`,
        )
        .run(NOW),
    /CHECK constraint failed/,
  );
  db.prepare("DELETE FROM users WHERE id = 'u-c1'").run();
  const kept = db.prepare('SELECT updated_by FROM content_tuning').get() as { updated_by: string | null };
  assert.equal(kept.updated_by, null, 'the override survives, with its actor link cleared');
  db.close();
});

/* -------------------------------------------------------------------- guilds --- */

test('guild membership cascades and allows only one guild per character', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedCharacter(db, 'c3', 'Cass');
  seedGuild(db, 'g1', 'c1');
  seedGuild(db, 'g2', 'c2');

  joinGuild(db, 'g1', 'c3', 'officer');

  assert.throws(() => joinGuild(db, 'g1', 'c3'), /UNIQUE constraint failed|PRIMARY KEY/, 'no duplicate roster row');
  assert.throws(() => joinGuild(db, 'g2', 'c3'), /UNIQUE constraint failed/, 'one guild per character');

  db.prepare('DELETE FROM characters WHERE id = ?').run('c3');
  const roster = db.prepare('SELECT char_id FROM guild_members WHERE guild_id = ?').all('g1') as { char_id: string }[];
  assert.deepEqual(
    roster.map((row) => row.char_id),
    ['c1'],
    'deleting a member removes only their roster row',
  );

  db.prepare('DELETE FROM guilds WHERE id = ?').run('g1');
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = ?').get('g1') as { n: number }).n,
    0,
    'deleting a guild removes its roster',
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('leadership is stored once: one owned guild, no leader rank on the roster', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedGuild(db, 'g1', 'c1');

  assert.throws(() => seedGuild(db, 'g2', 'c1'), /UNIQUE constraint failed/, 'a character can own at most one guild');
  assert.throws(
    () => joinGuild(db, 'g1', 'c2', 'leader'),
    /CHECK constraint failed/,
    'the roster has no second copy of the leader flag',
  );
  assert.throws(
    () => joinGuild(db, 'g1', 'c2', 'emperor'),
    /CHECK constraint failed/,
    'unknown ranks must be rejected',
  );

  const leader = db
    .prepare(
      'SELECT g.leader_char_id, m.rank FROM guilds g JOIN guild_members m ON m.guild_id = g.id AND m.char_id = g.leader_char_id WHERE g.id = ?',
    )
    .get('g1') as { leader_char_id: string; rank: string } | undefined;
  assert.deepEqual({ ...leader }, { leader_char_id: 'c1', rank: 'officer' }, 'the leader holds a normal roster row');
  db.close();
});

test('deleting the leader character removes the guild and the whole roster', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedGuild(db, 'g1', 'c1');
  joinGuild(db, 'g1', 'c2', 'member');

  db.prepare('DELETE FROM characters WHERE id = ?').run('c1');

  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM guilds').get() as { n: number }).n,
    0,
    'guild dies with its leader',
  );
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM guild_members').get() as { n: number }).n, 0);
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM characters').get() as { n: number }).n,
    1,
    'other characters survive',
  );
  db.close();
});

test('guild values are range checked and the member limit is enforced', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedCharacter(db, 'c3', 'Cass');
  seedCharacter(db, 'c4', 'Dane');
  assert.throws(() => seedGuild(db, 'g1', 'c1', { treasury: -1 }), /CHECK constraint failed/);
  assert.throws(() => seedGuild(db, 'g2', 'c1', { memberLimit: 1 }), /CHECK constraint failed/);
  assert.throws(
    () =>
      db
        .prepare(
          "INSERT INTO guilds (id, name, name_lower, tag, tag_lower, leader_char_id, created_at, updated_at) VALUES ('g4', 'No', 'no', 'NO', 'no', 'c1', ?, ?)",
        )
        .run(NOW, NOW),
    /CHECK constraint failed/,
    'guild names shorter than three characters are rejected',
  );

  seedGuild(db, 'g5', 'c1', { memberLimit: 2 });
  joinGuild(db, 'g5', 'c2');
  assert.throws(
    () => joinGuild(db, 'g5', 'c3'),
    /guild member limit reached/,
    'a full guild refuses another member at the database level',
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM guild_members WHERE guild_id = 'g5'").get() as { n: number }).n,
    2,
  );
  db.close();
});

test('guild invitations, vault rows, missions and upgrades belong to exactly one guild', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedGuild(db, 'g1', 'c1');

  db.prepare(
    'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('b1', 'g1', '{"id":"it1","name":"Blade"}', 1, 'c1', NOW);
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('b2', 'g1', '{"id":"it2"}', 0, 'c1', NOW),
    /CHECK constraint failed/,
    'an empty stack is not a deposit',
  );
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('b3', 'g1', 'not json', 1, 'c1', NOW),
    /CHECK constraint failed/,
    'the vault stores real items only',
  );

  db.prepare(
    'INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('i1', 'g1', 'c1', 'c2', NOW, NOW + 1000);
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('i2', 'g1', 'c1', 'c2', NOW, NOW + 1000),
    /UNIQUE constraint failed/,
    'one pending invitation per guild and character',
  );
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('i3', 'g1', 'c1', 'c2', NOW, NOW),
    /CHECK constraint failed/,
    'an invitation cannot expire before it was sent',
  );

  db.prepare(
    'INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at) VALUES (?, ?, ?, 0, ?, ?, ?)',
  ).run('m1', 'g1', 'war-chest', 500, 'active', NOW);
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at) VALUES (?, ?, ?, 0, ?, ?, ?)',
        )
        .run('m2', 'g1', 'war-chest', 500, 'active', NOW),
    /UNIQUE constraint failed/,
    'a mission is worked on once per guild',
  );
  assert.throws(
    () =>
      db
        .prepare(
          "INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at) VALUES ('m3', 'g1', 'stockpile', 10, 10, 'complete', ?)",
        )
        .run(NOW),
    /CHECK constraint failed/,
    'a completed mission records when it finished',
  );

  db.prepare(
    "INSERT INTO guild_upgrades (guild_id, upgrade_key, level, purchased_at) VALUES ('g1', 'vault', 1, ?)",
  ).run(NOW);
  assert.throws(
    () =>
      db
        .prepare("INSERT INTO guild_upgrades (guild_id, upgrade_key, level, purchased_at) VALUES ('g1', 'vault', 1, ?)")
        .run(NOW),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'an upgrade is owned once',
  );
  assert.throws(
    () =>
      db
        .prepare("INSERT INTO guild_upgrades (guild_id, upgrade_key, level, purchased_at) VALUES ('g1', 'hall', 0, ?)")
        .run(NOW),
    /CHECK constraint failed/,
    'a purchase has a level',
  );

  db.prepare('DELETE FROM guilds WHERE id = ?').run('g1');
  for (const table of ['guild_invites', 'guild_bank', 'guild_bank_log', 'guild_missions', 'guild_upgrades']) {
    assert.equal(
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
      0,
      `deleting a guild clears ${table}`,
    );
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

/* -------------------------------------------------------------------- parties --- */

test('party membership cascades and enforces one party per character', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedCharacter(db, 'c3', 'Cass');
  seedParty(db, 'p1', 'c1');
  seedParty(db, 'p2', 'c2');

  joinParty(db, 'p1', 'c3');
  assert.throws(() => joinParty(db, 'p1', 'c3'), /UNIQUE constraint failed|PRIMARY KEY/, 'no duplicate membership');
  assert.throws(() => joinParty(db, 'p2', 'c3'), /UNIQUE constraint failed/, 'one party per character');
  assert.throws(() => joinParty(db, 'p1', 'c2', 2), /CHECK constraint failed/, 'ready is a 0/1 flag');
  assert.throws(() => seedParty(db, 'p3', 'c3', 20), /CHECK constraint failed/, 'the party size column is capped');

  db.prepare('DELETE FROM parties WHERE id = ?').run('p1');
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM party_members WHERE party_id = 'p1'").get() as { n: number }).n,
    0,
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM party_members WHERE party_id = 'p2'").get() as { n: number }).n,
    1,
    'disbanding one party leaves another party intact',
  );

  db.prepare('DELETE FROM characters WHERE id = ?').run('c2');
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM parties WHERE id = 'p2'").get() as { n: number }).n,
    0,
    'party dies with its leader',
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM party_members WHERE party_id = 'p2'").get() as { n: number }).n,
    0,
  );
  db.close();
});

test('a party refuses members past its size cap', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedCharacter(db, 'c3', 'Cass');
  seedParty(db, 'p1', 'c1', 2);
  joinParty(db, 'p1', 'c2');

  assert.throws(() => joinParty(db, 'p1', 'c3'), /party is full/, 'a full party refuses a third member');
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM party_members WHERE party_id = 'p1'").get() as { n: number }).n,
    2,
  );
  db.close();
});

/* ---------------------------------------------------------------- friendships --- */

test('friend requests are unique per pair regardless of direction', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const request = (id: string, from: string, to: string, status = 'pending') =>
    db
      .prepare(
        'INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, from, to, status, NOW);

  request('f1', 'c1', 'c2');
  const pair = db.prepare("SELECT pair_low, pair_high FROM friendships WHERE id = 'f1'").get() as {
    pair_low: string;
    pair_high: string;
  };
  assert.equal(pair.pair_low, 'c1', 'pair columns are canonical regardless of who asked');
  assert.equal(pair.pair_high, 'c2');

  assert.throws(() => request('f2', 'c2', 'c1'), /UNIQUE constraint failed/, 'the reverse direction collides');
  assert.throws(() => request('f3', 'c1', 'c1'), /CHECK constraint failed/, 'a character cannot befriend themselves');
  assert.throws(() => request('f4', 'c1', 'c2', 'enemy'), /CHECK constraint failed/, 'unknown states are rejected');

  db.prepare("UPDATE friendships SET status = 'accepted', responded_at = ? WHERE id = 'f1'").run(NOW);
  assert.throws(
    () => request('f5', 'c1', 'c2', 'pending'),
    /UNIQUE constraint failed/,
    'an accepted friendship still blocks a second request row',
  );
  assert.throws(
    () =>
      db
        .prepare(
          "INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at, responded_at) VALUES ('f6', 'c1', 'c2', 'pending', ?, ?)",
        )
        .run(NOW, NOW),
    /CHECK constraint failed/,
    'a pending request cannot already be answered',
  );

  db.prepare('DELETE FROM characters WHERE id = ?').run('c2');
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM friendships').get() as { n: number }).n,
    0,
    'friendship dies with either side',
  );
  db.close();
});

/* ----------------------------------------------------------------------- mail --- */

test('mail cascades to the recipient and survives its sender', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const send = (id: string, sender: string | null, recipient: string, subject: string, gold = 0, items = '[]') =>
    db
      .prepare(
        `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, body, gold, items_json, created_at, expires_at)
         VALUES (?, ?, 'Sender', ?, ?, '', ?, ?, ?, ?)`,
      )
      .run(id, sender, recipient, subject, gold, items, NOW, NOW + 86_400_000);

  send('m1', 'c1', 'c2', 'Welcome');
  send('m2', null, 'c2', 'System reward', 250);
  send('m3', 'c1', 'c1', 'Note to self', 0, '[{"templateId":"iron_sword","qty":1}]');

  assert.throws(() => send('m4', 'c1', 'c2', ''), /CHECK constraint failed/, 'subjects cannot be empty');
  assert.throws(
    () => send('m5', 'c1', 'c2', 'Negative', -10),
    /CHECK constraint failed/,
    'mail cannot carry negative gold',
  );
  assert.throws(
    () => send('m6', 'c1', 'c2', 'Bad items', 0, 'not json'),
    /CHECK constraint failed/,
    'item payloads must be JSON',
  );
  assert.throws(
    () => send('m7', 'c1', 'c2', 'Object items', 0, '{"templateId":"iron_sword"}'),
    /CHECK constraint failed/,
    'attachments must be an array, not a bare object',
  );
  assert.equal(
    (
      db.prepare("SELECT COUNT(*) AS n FROM mail WHERE recipient_char_id = 'c2' AND read_at IS NULL").get() as {
        n: number;
      }
    ).n,
    2,
    'the unread index query returns only this inbox',
  );

  db.prepare('DELETE FROM characters WHERE id = ?').run('c1');
  const remaining = db.prepare('SELECT sender_char_id, sender_name FROM mail ORDER BY id').all() as {
    sender_char_id: string | null;
    sender_name: string;
  }[];
  assert.equal(remaining.length, 2, 'mail already received is kept when the sender is deleted');
  assert.deepEqual(
    remaining.map((row) => row.sender_char_id),
    [null, null],
    'sender references are nulled, not cascaded',
  );
  assert.equal(remaining[0]!.sender_name, 'Sender', 'the display name snapshot survives');

  db.prepare('DELETE FROM characters WHERE id = ?').run('c2');
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM mail').get() as { n: number }).n,
    0,
    'the inbox dies with its recipient',
  );
  db.close();
});

/* -------------------------------------------------------------------- ledger --- */

test('the player ledger is append-only and reconciles against the balance', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const write = (
    id: string,
    currency: string,
    amount: number,
    balance: number,
    item: string | null = null,
    counterparty: string | null = null,
    at = NOW,
  ) =>
    db
      .prepare(
        `INSERT INTO player_transactions (id, char_id, kind, currency, amount, balance_after, item_template_id, ref_type, ref_id, counterparty_char_id, at)
         VALUES (?, 'c1', 'market', ?, ?, ?, ?, 'market', 'sale-1', ?, ?)`,
      )
      .run(id, currency, amount, balance, item, counterparty, at);

  write('t1', 'gold', -500, 1_500, null, null, NOW);
  write('t2', 'gold', 500, 2_000, null, 'c2', NOW + 1);
  write('t3', 'item', 1, 1, 'iron_sword');

  assert.throws(() => write('t4', 'gold', 0, 100), /CHECK constraint failed/, 'zero-value rows are meaningless');
  assert.throws(() => write('t5', 'gold', 10, -1), /CHECK constraint failed/, 'a balance can never go negative');
  assert.throws(() => write('t6', 'item', 1, 1, null), /CHECK constraint failed/, 'item rows must name a template');
  assert.throws(
    () => write('t7', 'gold', 10, 10, 'iron_sword'),
    /CHECK constraint failed/,
    'currency rows carry no template',
  );
  assert.throws(
    () => write('t8', 'item', -1, 1, 'iron_sword'),
    /CHECK constraint failed/,
    'items only move in positive quantities',
  );
  assert.throws(() => write('t9', 'gold', 10, 10, null, 'c1'), /CHECK constraint failed/, 'no self-dealing');

  assert.throws(
    () => db.prepare("UPDATE player_transactions SET amount = 999999 WHERE id = 't1'").run(),
    /append-only/,
    'history cannot be rewritten to cover a gold dupe',
  );

  // Reconcile: the ledger's running balance must arrive at the stored balance.
  db.prepare('UPDATE characters SET gold = 2000 WHERE id = ?').run('c1');
  const stored = (db.prepare("SELECT gold FROM characters WHERE id = 'c1'").get() as { gold: number }).gold;
  const rows = db
    .prepare(
      "SELECT amount, balance_after FROM player_transactions WHERE char_id = 'c1' AND currency = 'gold' ORDER BY at, id",
    )
    .all() as { amount: number; balance_after: number }[];
  const opening = stored - rows.reduce((sum, row) => sum + row.amount, 0);
  let running = opening;
  for (const row of rows) {
    running += row.amount;
    assert.equal(row.balance_after, running, 'each ledger row records the balance it produced');
  }
  assert.equal(running, stored, 'the ledger arrives at the character balance');
  assert.equal(running, 2_000);

  db.prepare('DELETE FROM characters WHERE id = ?').run('c1');
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM player_transactions').get() as { n: number }).n,
    0,
    'ledger rows go only when the character does',
  );
  db.close();
});

/* ---------------------------------------------------------------- world state --- */

test('world events allow one active event per world and reject impossible windows', () => {
  const db = fresh();
  const insert = (
    id: string,
    worldId: string,
    status: string,
    startsAt = NOW,
    endsAt = NOW + 3_600_000,
    payload = '{}',
  ) =>
    db
      .prepare(
        `INSERT INTO world_events (id, event_key, world_id, kind, title, status, payload_json, starts_at, ends_at, created_at, updated_at)
         VALUES (?, 'eclipse', ?, 'invasion', 'Eclipse', ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, worldId, status, payload, startsAt, endsAt, NOW, NOW);

  insert('e1', 'crossroads', 'active');
  insert('e2', 'verdant', 'active');
  assert.throws(() => insert('e3', 'crossroads', 'active'), /UNIQUE constraint failed/, 'one active event per world');
  insert('e4', 'crossroads', 'scheduled');

  assert.throws(() => insert('e5', 'crossroads', 'paused'), /CHECK constraint failed/);
  assert.throws(
    () => insert('e6', 'crossroads', 'scheduled', NOW, NOW),
    /CHECK constraint failed/,
    'an event must end after it starts',
  );
  assert.throws(
    () => insert('e8', 'crossroads', 'scheduled', NOW, NOW + 1, 'not json'),
    /CHECK constraint failed/,
    'payloads must be valid JSON',
  );
  assert.throws(
    () => insert('e9', 'crossroads', 'scheduled', NOW, NOW + 1, '[]'),
    /CHECK constraint failed/,
    'an event payload is an object, not an array',
  );

  db.prepare("UPDATE world_events SET status = 'resolved' WHERE id = 'e1'").run();
  insert('e7', 'crossroads', 'active');
  db.close();
});

/* --------------------------------------------------------------- achievements --- */

test('achievements are unique per character and only unlock at their target', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const grant = (
    id: string,
    charId: string,
    achievementId: string,
    progress: number,
    target: number,
    unlockedAt: number | null,
    claimedAt: number | null = null,
  ) =>
    db
      .prepare(
        `INSERT INTO achievements (id, char_id, achievement_id, category, progress, target, unlocked_at, claimed_at, created_at, updated_at)
         VALUES (?, ?, ?, 'combat', ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, charId, achievementId, progress, target, unlockedAt, claimedAt, NOW, NOW);

  grant('a1', 'c1', 'first_blood', 1, 1, NOW);
  grant('a2', 'c2', 'first_blood', 1, 1, NOW);

  assert.throws(
    () => grant('a3', 'c1', 'first_blood', 1, 1, NOW),
    /UNIQUE constraint failed/,
    'no duplicate unlock rows',
  );
  assert.throws(
    () => grant('a4', 'c1', 'slayer', 5, 3, NOW),
    /CHECK constraint failed/,
    'progress cannot pass the target',
  );
  assert.throws(
    () => grant('a5', 'c1', 'slayer', 3, 3, null),
    /CHECK constraint failed/,
    'reaching the target must unlock',
  );
  assert.throws(() => grant('a6', 'c1', 'slayer', 1, 3, NOW), /CHECK constraint failed/, 'cannot unlock early');
  assert.throws(() => grant('a7', 'c1', 'slayer', 0, 0, null), /CHECK constraint failed/, 'targets must be positive');
  assert.throws(
    () => grant('a8', 'c1', 'slayer', 1, 1, null, NOW),
    /CHECK constraint failed/,
    'a reward cannot be claimed for an achievement that was never unlocked',
  );
  assert.throws(
    () => grant('a9', 'c1', 'slayer', 1, 1, NOW, NOW - 1),
    /CHECK constraint failed/,
    'a claim cannot precede its unlock',
  );

  grant('a10', 'c1', 'slayer', 2, 3, null);
  db.prepare("UPDATE achievements SET progress = 3, unlocked_at = ?, claimed_at = ? WHERE id = 'a10'").run(NOW, NOW);
  assert.equal(
    (db.prepare("SELECT claimed_at FROM achievements WHERE id = 'a10'").get() as { claimed_at: number }).claimed_at,
    NOW,
    'a claim after the unlock is allowed',
  );

  db.prepare('DELETE FROM characters WHERE id = ?').run('c1');
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM achievements WHERE char_id = 'c1'").get() as { n: number }).n, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM achievements WHERE char_id = 'c2'").get() as { n: number }).n, 1);
  db.close();
});

/* --------------------------------------------------------------- leaderboards --- */

test('leaderboard snapshots cascade, keep one row per rank and rank characters only', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const board = (id: string, scope = 'global', worldId = '', season = '', key = 'power') =>
    db
      .prepare(
        `INSERT INTO leaderboards (id, key, scope, world_id, season, period_start, computed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, key, scope, worldId, season, NOW, NOW, NOW);

  const place = (boardId: string, charId: string, rank: number, score: number, detail = '{}') =>
    db
      .prepare(
        'INSERT INTO leaderboard_entries (leaderboard_id, char_id, score, rank, detail_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(boardId, charId, score, rank, detail, NOW);

  board('b1');
  place('b1', 'c1', 1, 9_000);
  place('b1', 'c2', 2, 8_000);

  assert.throws(
    () => place('b1', 'c1', 3, 1_000),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'one row per character per board',
  );
  assert.throws(() => place('b1', 'c2', 1, 7_000), /UNIQUE constraint failed/, 'two characters cannot share a rank');
  assert.throws(() => place('b1', 'c2', 0, 7_000), /CHECK constraint failed/, 'ranks start at one');
  assert.throws(() => place('b1', 'c2', 3, 7_000, '[]'), /CHECK constraint failed/, 'entry detail is an object');
  assert.throws(() => board('b2', 'world'), /CHECK constraint failed/, 'world boards must name a world');
  assert.throws(() => board('b3', 'season'), /CHECK constraint failed/, 'season boards must name a season');
  assert.throws(
    () => board('b4', 'guild'),
    /CHECK constraint failed/,
    'guild rankings have no storage yet, so the scope is refused instead of silently misranking characters',
  );
  assert.throws(() => board('b5', 'galaxy'), /CHECK constraint failed/, 'unknown scopes are rejected');
  assert.throws(
    () => board('b7', 'global', '', '', 'guild_xp'),
    /CHECK constraint failed/,
    'unknown keys are rejected',
  );

  board('b6', 'world', 'crossroads');
  assert.throws(
    () => board('b8', 'world', 'crossroads'),
    /UNIQUE constraint failed/,
    'the same board cannot be created twice for one period',
  );

  db.prepare('DELETE FROM leaderboards WHERE id = ?').run('b1');
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM leaderboard_entries').get() as { n: number }).n,
    0,
    'entries die with their board',
  );

  board('b9');
  place('b9', 'c1', 1, 1);
  db.prepare('DELETE FROM characters WHERE id = ?').run('c1');
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM leaderboard_entries').get() as { n: number }).n,
    0,
    'entries die with their character',
  );
  db.close();
});

/* ------------------------------------------------------------- rollback safety --- */

test('every migration rolls back cleanly even with data in the new tables', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedGuild(db, 'g1', 'c1');
  joinGuild(db, 'g1', 'c2', 'member');
  seedParty(db, 'p1', 'c1');
  joinParty(db, 'p1', 'c2');
  db.prepare(
    'INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run('f1', 'c1', 'c2', 'accepted', NOW);
  db.prepare(
    `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, gold, created_at, expires_at)
     VALUES ('m1', 'c1', 'Aria', 'c2', 'Hi', 10, ?, ?)`,
  ).run(NOW, NOW + 1000);
  db.prepare(
    `INSERT INTO player_transactions (id, char_id, kind, currency, amount, balance_after, at)
     VALUES ('t1', 'c1', 'quest', 'gold', 100, 100, ?)`,
  ).run(NOW);
  db.prepare(
    `INSERT INTO world_events (id, event_key, world_id, kind, title, status, starts_at, ends_at, created_at, updated_at)
     VALUES ('e1', 'eclipse', 'crossroads', 'invasion', 'Eclipse', 'active', ?, ?, ?, ?)`,
  ).run(NOW, NOW + 1000, NOW, NOW);
  db.prepare(
    `INSERT INTO achievements (id, char_id, achievement_id, progress, target, unlocked_at, created_at, updated_at)
     VALUES ('a1', 'c1', 'first_blood', 1, 1, ?, ?, ?)`,
  ).run(NOW, NOW, NOW);
  db.prepare(
    `INSERT INTO leaderboards (id, key, scope, period_start, computed_at, created_at)
     VALUES ('b1', 'power', 'global', ?, ?, ?)`,
  ).run(NOW, NOW, NOW);
  db.prepare(
    "INSERT INTO leaderboard_entries (leaderboard_id, char_id, score, rank, updated_at) VALUES ('b1', 'c1', 10, 1, ?)",
  ).run(NOW);
  db.prepare(
    'INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('i1', 'p1', 'c1', 'c2', NOW, NOW + 1000);
  db.prepare(
    `INSERT INTO party_encounters
       (id, party_id, kind, world_id, location_id, enemy_id, hp, max_hp, phase, phase_name, telegraph,
        statuses_json, ability_cooldowns_json, round, log_json, created_at, updated_at)
     VALUES ('pe1', 'p1', 'wild', 'crossroads', 'crossroads.plaza', 'training-construct', 40, 120, 1, NULL, NULL,
             '[]', '{}', 1, '[]', ?, ?)`,
  ).run(NOW, NOW);
  db.prepare(
    'INSERT INTO party_encounter_participants (encounter_id, char_id, damage, joined_at) VALUES (?, ?, ?, ?)',
  ).run('pe1', 'c1', 12, NOW);
  db.prepare(
    `INSERT INTO loot_rolls (id, party_id, encounter_id, item_json, rule, status, winner_char_id, created_at, resolved_at)
     VALUES ('l1', 'p1', 'pe1', '{"id":"it1","name":"Blade"}', 'need_greed', 'open', NULL, ?, NULL)`,
  ).run(NOW);
  db.prepare('INSERT INTO loot_roll_eligible (roll_id, char_id, joined_at) VALUES (?, ?, ?)').run('l1', 'c1', NOW);
  db.prepare('INSERT INTO loot_roll_votes (roll_id, char_id, choice, created_at) VALUES (?, ?, ?, ?)').run(
    'l1',
    'c1',
    'need',
    NOW,
  );

  db.prepare(
    'INSERT INTO guild_invites (id, guild_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('gi1', 'g1', 'c1', 'c2', NOW, NOW + 1000);
  db.prepare(
    `INSERT INTO guild_bank (id, guild_id, item_json, qty, deposited_by, deposited_at)
     VALUES ('gb1', 'g1', '{"id":"it1","name":"Blade"}', 1, 'c1', ?)`,
  ).run(NOW);
  db.prepare(
    `INSERT INTO guild_bank_log (id, guild_id, char_id, char_name, action, detail, amount, at)
     VALUES ('gl1', 'g1', 'c1', 'Aria', 'gold_deposit', 'Banked 10 gold', 10, ?)`,
  ).run(NOW);
  db.prepare(
    `INSERT INTO guild_missions (id, guild_id, mission_key, progress, target, status, started_at)
     VALUES ('gm1', 'g1', 'war-chest', 0, 500, 'active', ?)`,
  ).run(NOW);
  db.prepare(
    "INSERT INTO guild_upgrades (guild_id, upgrade_key, level, purchased_at) VALUES ('g1', 'vault', 1, ?)",
  ).run(NOW);
  db.prepare(
    `INSERT INTO raid_lockouts (char_id, raid_id, boss_id, period_start, cleared_at)
     VALUES ('c1', 'sundered-spire', 'spire-tyrant', ?, ?)`,
  ).run(NOW, NOW + 1000);
  db.prepare(
    `INSERT INTO content_tuning (kind, content_id, field, value_json, updated_by, updated_at)
     VALUES ('enemy', 'training-construct', 'hp', '120', 'u-c1', ?)`,
  ).run(NOW);
  db.prepare(
    'INSERT INTO character_travel_companions (char_id, companion_id, unlocked_at, active) VALUES (?, ?, ?, 1)',
  ).run('c1', 'mossback', NOW);

  assert.deepEqual(
    [
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
      rollbackMigration(db),
    ],
    [
      '0059',
      '0058',
      '0057',
      '0056',
      '0055',
      '0054',
      '0053',
      '0052',
      '0051',
      '0050',
      '0049',
      '0048',
      '0047',
      '0046',
      '0045',
      '0044',
      '0043',
      '0042',
      '0041',
      '0040',
      '0039',
      '0038',
      '0037',
      '0036',
      '0035',
      '0034',
      '0033',
      '0032',
      '0031',
      '0030',
      '0029',
      '0028',
      '0027',
      '0026',
      '0025',
      '0024',
      '0023',
      '0022',
      '0021',
      '0020',
      '0019',
      '0018',
      '0017',
      '0016',
      '0015',
      '0014',
      '0013',
      '0012',
      '0011',
      '0010',
      '0009',
      '0008',
      '0007',
      '0006',
      '0005',
      '0004',
      '0003',
      '0002',
      '0001',
    ],
  );
  assert.deepEqual(
    tableNames(db).filter((name) => !name.startsWith('sqlite_')),
    ['schema_migrations'],
    'the database is empty again',
  );
  assert.deepEqual(db.prepare('SELECT * FROM schema_migrations').all(), []);
  assert.equal(rollbackMigration(db), null);
  db.close();
});

test('a house name and guestbook rows are bounded and cascade', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  db.prepare(
    'INSERT INTO houses (char_id, house_type, name, price_paid, purchased_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('c1', 'lodging', '', 1200, NOW, NOW);
  assert.throws(
    () => db.prepare("UPDATE houses SET name = ? WHERE char_id = 'c1'").run('x'.repeat(41)),
    /CHECK constraint failed/,
    'a house name is capped at 40 characters',
  );

  const guestbook = db.prepare(
    `INSERT INTO house_guestbook (id, house_char_id, visitor_char_id, visitor_name, note, visited_at)
     VALUES (?, 'c1', 'c2', 'Bram', ?, ?)`,
  );
  guestbook.run('g1', 'A fine room.', NOW);
  assert.throws(() => guestbook.run('g2', '', NOW), /CHECK constraint failed/, 'a note cannot be empty');
  assert.throws(
    () => guestbook.run('g3', 'x'.repeat(161), NOW),
    /CHECK constraint failed/,
    'a note is capped at 160 characters',
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO house_guestbook (id, house_char_id, visitor_char_id, visitor_name, note, visited_at)
           VALUES ('g4', 'c1', 'c2', 'Bram', 'A second row.', ?)`,
        )
        .run(NOW),
    /UNIQUE constraint failed/,
    'one row per visitor per house',
  );

  db.prepare("DELETE FROM characters WHERE id = 'c2'").run();
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM house_guestbook').get() as { n: number }).n,
    0,
    'a deleted visitor takes their note',
  );
  db.prepare(
    "INSERT INTO house_guestbook (id, house_char_id, visitor_char_id, visitor_name, note, visited_at) VALUES ('g5', 'c1', 'c1', 'Aria', 'My own note.', ?)",
  ).run(NOW);
  db.prepare("DELETE FROM characters WHERE id = 'c1'").run();
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM house_guestbook').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM houses').get() as { n: number }).n, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('a deleted character cannot leave rows pointing at it', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedGuild(db, 'g1', 'c1');
  joinGuild(db, 'g1', 'c2', 'member');
  seedParty(db, 'p1', 'c1');
  joinParty(db, 'p1', 'c2');
  db.prepare(
    'INSERT INTO friendships (id, requester_char_id, addressee_char_id, status, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run('f1', 'c1', 'c2', 'pending', NOW);
  db.prepare(
    `INSERT INTO mail (id, sender_char_id, sender_name, recipient_char_id, subject, created_at, expires_at)
     VALUES ('m1', 'c2', 'Bram', 'c1', 'Hello', ?, ?)`,
  ).run(NOW, NOW + 1000);
  db.prepare(
    `INSERT INTO achievements (id, char_id, achievement_id, progress, target, created_at, updated_at)
     VALUES ('a1', 'c1', 'first_blood', 0, 1, ?, ?)`,
  ).run(NOW, NOW);
  db.prepare(
    'INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run('i1', 'p1', 'c1', 'c2', NOW, NOW + 1000);
  db.prepare(
    `INSERT INTO party_encounters
       (id, party_id, kind, world_id, location_id, enemy_id, hp, max_hp, phase, phase_name, telegraph,
        statuses_json, ability_cooldowns_json, round, log_json, created_at, updated_at)
     VALUES ('pe1', 'p1', 'wild', 'crossroads', 'crossroads.plaza', 'training-construct', 40, 120, 1, NULL, NULL,
             '[]', '{}', 1, '[]', ?, ?)`,
  ).run(NOW, NOW);
  db.prepare(
    'INSERT INTO party_encounter_participants (encounter_id, char_id, damage, joined_at) VALUES (?, ?, ?, ?)',
  ).run('pe1', 'c1', 12, NOW);
  db.prepare(
    `INSERT INTO loot_rolls (id, party_id, encounter_id, item_json, rule, status, winner_char_id, created_at, resolved_at)
     VALUES ('l1', 'p1', 'pe1', '{"id":"it1","name":"Blade"}', 'need_greed', 'open', NULL, ?, NULL)`,
  ).run(NOW);
  db.prepare('INSERT INTO loot_roll_eligible (roll_id, char_id, joined_at) VALUES (?, ?, ?)').run('l1', 'c1', NOW);
  db.prepare('INSERT INTO loot_roll_votes (roll_id, char_id, choice, created_at) VALUES (?, ?, ?, ?)').run(
    'l1',
    'c1',
    'need',
    NOW,
  );

  db.prepare('DELETE FROM characters WHERE id = ?').run('c1');

  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [], 'no orphaned references remain');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM guild_members').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM guilds').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM parties').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM friendships').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM mail').get() as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM achievements').get() as { n: number }).n, 0);
  for (const table of [
    'party_invites',
    'party_encounters',
    'party_encounter_participants',
    'loot_rolls',
    'loot_roll_eligible',
    'loot_roll_votes',
  ]) {
    assert.equal(
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
      0,
      `${table} rows go with the character they belong to`,
    );
  }
  db.close();
});

test('a party holds one shared fight and loot rolls cannot be forged', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedParty(db, 'p1', 'c1');
  seedParty(db, 'p2', 'c2');
  const fight = db.prepare(
    `INSERT INTO party_encounters
       (id, party_id, kind, world_id, location_id, enemy_id, hp, max_hp, phase, phase_name, telegraph,
        statuses_json, ability_cooldowns_json, round, log_json, created_at, updated_at)
     VALUES (?, ?, 'wild', 'crossroads', 'crossroads.plaza', 'training-construct', 120, 120, 1, NULL, NULL,
             '[]', '{}', 1, '[]', ?, ?)`,
  );
  fight.run('pe1', 'p1', NOW, NOW);
  assert.throws(() => fight.run('pe2', 'p1', NOW, NOW), /UNIQUE constraint failed/, 'one fight per party');

  const participant = db.prepare(
    'INSERT INTO party_encounter_participants (encounter_id, char_id, damage, joined_at) VALUES (?, ?, ?, ?)',
  );
  participant.run('pe1', 'c1', 0, NOW);
  assert.throws(() => participant.run('pe1', 'c1', 0, NOW), /UNIQUE|PRIMARY KEY/, 'one row per fighter per fight');

  const roll = db.prepare(
    `INSERT INTO loot_rolls (id, party_id, encounter_id, item_json, rule, status, winner_char_id, created_at, resolved_at)
     VALUES (?, 'p1', 'pe1', '{"id":"it1"}', 'need_greed', ?, ?, ?, ?)`,
  );
  assert.throws(
    () => roll.run('l-bad-status', 'pending', null, NOW, null),
    /CHECK constraint failed/,
    'only open, awarded or unclaimed exist',
  );
  assert.throws(
    () => roll.run('l-awarded-no-winner', 'awarded', null, NOW, NOW),
    /CHECK constraint failed/,
    'an awarded roll must name its winner',
  );
  roll.run('l1', 'open', null, NOW, null);

  assert.throws(
    () =>
      db
        .prepare('INSERT INTO loot_roll_votes (roll_id, char_id, choice, created_at) VALUES (?, ?, ?, ?)')
        .run('l1', 'c1', 'mine', NOW),
    /CHECK constraint failed/,
    'a vote is need, greed or pass',
  );
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('i-bad', 'p1', 'c1', 'c2', NOW, NOW - 1),
    /CHECK constraint failed/,
    'an invitation cannot expire before it was made',
  );
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO party_invites (id, party_id, inviter_char_id, invitee_char_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('i-self', 'p1', 'c1', 'c1', NOW, NOW + 1000),
    /CHECK constraint failed/,
    'a character cannot invite themselves',
  );
  db.close();
});

/* --------------------------------------------------------------- pvp arena --- */

test('the arena schema protects identities, ratings and payouts', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  seedCharacter(db, 'c3', 'Cass');

  const rating = db.prepare(
    'INSERT INTO pvp_ratings (char_id, season, rating, peak, wins, losses, streak, rated_matches, updated_at) VALUES (?, ?, ?, ?, 0, 0, 0, 0, ?)',
  );
  rating.run('c1', 's1', 1000, 1000, NOW);
  assert.throws(() => rating.run('c2', 's1', 99, 1000, NOW), /CHECK constraint failed/, 'rating floor holds');
  assert.throws(
    () => rating.run('c1', 's1', 1000, 1000, NOW),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'one rating row per character and season',
  );

  const defense = db.prepare(
    'INSERT INTO pvp_defense_teams (char_id, season, snapshot_json, power, tactics, version, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
  );
  defense.run('c2', 's1', '{"stats":{}}', 100, 'balanced', NOW);
  assert.throws(() => defense.run('c3', 's1', '{"stats":{}}', 100, 'berserk', NOW), /CHECK constraint failed/);
  assert.throws(() => defense.run('c3', 's1', '"not an object"', 100, 'balanced', NOW), /CHECK constraint failed/);

  const match = db.prepare(
    `INSERT INTO pvp_matches
       (id, season, mode, status, attacker_char_id, defender_char_id, attacker_rating, defender_rating,
        seed, state_json, rated, created_at, started_at, last_action_at, turn_deadline)
     VALUES (?, 's1', ?, 'active', ?, ?, 1000, 1000, 'seed', '{}', 1, ?, ?, ?, ?)`,
  );
  assert.throws(() => match.run('m-self', 'async', 'c1', 'c1', NOW, NOW, NOW, NOW + 1000), /CHECK constraint failed/);
  match.run('m1', 'async', 'c1', 'c2', NOW, NOW, NOW, NOW + 1000);
  assert.throws(
    () => match.run('m2', 'live', 'c1', 'c3', NOW, NOW, NOW, NOW + 1000),
    /UNIQUE constraint failed/,
    'one active match per attacker',
  );
  assert.throws(
    () => match.run('m3', 'live', 'c3', 'c2', NOW, NOW, NOW, NOW + 1000),
    /UNIQUE constraint failed/,
    'one active match per defender',
  );
  db.prepare("UPDATE pvp_matches SET status = 'finished', finished_at = ? WHERE id = 'm1'").run(NOW);
  match.run('m2', 'live', 'c1', 'c3', NOW, NOW, NOW, NOW + 1000);

  const action = db.prepare(
    'INSERT INTO pvp_actions (match_id, char_id, round, action_json, submitted_at) VALUES (?, ?, ?, ?, ?)',
  );
  action.run('m2', 'c1', 1, '{"action":"attack"}', NOW);
  assert.throws(() => action.run('m2', 'c1', 1, '{"action":"guard"}', NOW), /UNIQUE constraint failed|PRIMARY KEY/);
  assert.throws(() => action.run('m2', 'c1', 2, '[]', NOW), /CHECK constraint failed/);

  db.prepare(
    'INSERT INTO pvp_pair_history (season, char_lo, char_hi, rated_matches, last_match_at) VALUES (?, ?, ?, 1, ?)',
  ).run('s1', 'c1', 'c2', NOW);
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO pvp_pair_history (season, char_lo, char_hi, rated_matches, last_match_at) VALUES (?, ?, ?, 1, ?)',
        )
        .run('s1', 'c3', 'c1', NOW),
    /CHECK constraint failed/,
    'pair rows are canonical',
  );

  const payout = db.prepare(
    'INSERT INTO pvp_payouts (match_id, char_id, kind, gold, xp, paid_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  payout.run('m1', 'c1', 'match', 40, 10, NOW);
  assert.throws(() => payout.run('m1', 'c1', 'match', 40, 10, NOW), /UNIQUE constraint failed|PRIMARY KEY/);
  assert.throws(() => payout.run('m1', 'c2', 'match', -1, 0, NOW), /CHECK constraint failed/);

  db.prepare("DELETE FROM characters WHERE id = 'c1'").run();
  const cascades: [string, string][] = [
    ['pvp_ratings', 'char_id = :id'],
    ['pvp_defense_teams', 'char_id = :id'],
    ['pvp_matches', 'attacker_char_id = :id OR defender_char_id = :id'],
    ['pvp_actions', 'char_id = :id'],
    ['pvp_pair_history', 'char_lo = :id OR char_hi = :id'],
    ['pvp_payouts', 'char_id = :id'],
  ];
  for (const [table, where] of cascades) {
    const params: Record<string, string> = { id: 'c1' };
    assert.equal(
      (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get(params) as { n: number }).n,
      0,
      `${table} cascaded`,
    );
  }
  db.close();
});

/* ------------------------------------------------------------ faction war --- */

test('the faction war schema keeps one war per cycle and an auditable ledger', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const war = db.prepare(
    `INSERT INTO faction_wars (id, world_id, cycle, starts_at, ends_at, status, settled_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  war.run('w1', 'verdant-frontier', 3, NOW, NOW + 1000, 'active', null, NOW);
  assert.throws(
    () => war.run('w-bad-window', 'verdant-frontier', 4, NOW, NOW, 'active', null, NOW),
    /CHECK constraint failed/,
    'a window must end after it starts',
  );
  assert.throws(
    () => war.run('w-bad-status', 'ashen-crown', 3, NOW, NOW + 1000, 'open', null, NOW),
    /CHECK constraint failed/,
    'only scheduled, active or settled exist',
  );
  assert.throws(
    () => war.run('w-settled-no-time', 'ashen-crown', 4, NOW, NOW + 1000, 'settled', null, NOW),
    /CHECK constraint failed/,
    'a settled war records when',
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO faction_wars
             (id, world_id, cycle, starts_at, ends_at, status, winner_faction_id, settled_at, created_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?, NULL, ?)`,
        )
        .run('w-active-winner', 'ashen-crown', 4, NOW, NOW + 1000, 'wardens-of-the-hedge', NOW),
    /CHECK constraint failed/,
    'an open war cannot name a winner',
  );
  assert.throws(
    () => war.run('w2', 'verdant-frontier', 3, NOW, NOW + 1000, 'scheduled', null, NOW),
    /UNIQUE constraint failed/,
    'one war per world and cycle',
  );

  db.prepare(
    'INSERT INTO faction_territories (world_id, faction_id, control_since, updated_at) VALUES (?, ?, ?, ?)',
  ).run('verdant-frontier', 'wardens-of-the-hedge', NOW, NOW);
  assert.throws(
    () =>
      db
        .prepare(
          'INSERT INTO faction_territories (world_id, faction_id, control_since, updated_at) VALUES (?, ?, ?, ?)',
        )
        .run('verdant-frontier', 'ashen-covenant', NOW, NOW),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'one owner per world',
  );

  const contribution = db.prepare(
    'INSERT INTO faction_war_contributions (war_id, char_id, faction_id, points, updated_at) VALUES (?, ?, ?, ?, ?)',
  );
  contribution.run('w1', 'c1', 'wardens-of-the-hedge', 50, NOW);
  assert.throws(
    () => contribution.run('w1', 'c1', 'wardens-of-the-hedge', 10, NOW),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'one contribution row per character and war',
  );
  assert.throws(
    () => contribution.run('w1', 'c2', 'ashen-covenant', -1, NOW),
    /CHECK constraint failed/,
    'contribution cannot go negative',
  );
  assert.throws(
    () => contribution.run('w-missing', 'c2', 'ashen-covenant', 1, NOW),
    /FOREIGN KEY constraint failed/,
    'contribution needs a real war',
  );

  const ledger = db.prepare(
    'INSERT INTO faction_war_ledger (id, war_id, char_id, faction_id, source, points, gold, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  ledger.run('l1', 'w1', 'c1', 'wardens-of-the-hedge', 'supply', 50, 500, NOW);
  ledger.run('l2', 'w1', 'c1', 'wardens-of-the-hedge', 'kill', 3, 0, NOW);
  assert.throws(
    () => ledger.run('l-bad-source', 'w1', 'c1', 'wardens-of-the-hedge', 'quest', 1, 0, NOW),
    /CHECK constraint failed/,
  );
  assert.throws(
    () => ledger.run('l-kill-gold', 'w1', 'c1', 'wardens-of-the-hedge', 'kill', 1, 10, NOW),
    /CHECK constraint failed/,
    'only supply carries gold',
  );
  assert.throws(
    () => ledger.run('l-zero', 'w1', 'c1', 'wardens-of-the-hedge', 'kill', 0, 0, NOW),
    /CHECK constraint failed/,
    'a ledger line records real points',
  );

  db.prepare("DELETE FROM characters WHERE id = 'c1'").run();
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM faction_war_contributions WHERE char_id = 'c1'").get() as { n: number }).n,
    0,
    'contributions cascade with the character',
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM faction_war_ledger WHERE char_id = 'c1'").get() as { n: number }).n,
    0,
    'ledger cascades with the character',
  );
  db.prepare("DELETE FROM faction_wars WHERE id = 'w1'").run();
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM faction_war_ledger').get() as { n: number }).n,
    0,
    'ledger cascades with the war',
  );
  db.close();
});

/* --------------------------------------------------------------- raids --- */

test('the raid schema enforces one lockout per character, raid and week', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');

  const lockout = db.prepare(
    `INSERT INTO raid_lockouts (char_id, raid_id, boss_id, period_start, cleared_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  lockout.run('c1', 'sundered-spire', 'spire-tyrant', NOW, NOW + 1000);
  assert.throws(
    () => lockout.run('c1', 'sundered-spire', 'spire-tyrant', NOW, NOW + 2000),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'one clear per character, raid and week',
  );
  lockout.run('c1', 'sundered-spire', 'spire-tyrant', NOW + 7 * 24 * 3600 * 1000, NOW + 7 * 24 * 3600 * 1000);
  assert.throws(
    () => lockout.run('c2', 'drowned-cathedral', 'drowned-choir', NOW, NOW - 1),
    /CHECK constraint failed/,
    'a clear cannot precede its lockout period',
  );
  assert.throws(
    () => lockout.run('missing', 'sundered-spire', 'spire-tyrant', NOW, NOW + 1),
    /FOREIGN KEY constraint failed/,
    'a lockout belongs to a real character',
  );

  seedParty(db, 'p1', 'c1');
  db.prepare(
    `INSERT INTO party_encounters
       (id, party_id, kind, world_id, location_id, enemy_id, hp, max_hp, phase, phase_name, telegraph,
        statuses_json, ability_cooldowns_json, round, log_json, created_at, updated_at)
     VALUES ('pe-raid', 'p1', 'boss', 'aegis-metro', 'sundered-spire', 'spire-tyrant', 100, 100, 1, NULL, NULL,
             '[]', '{}', 1, '[]', ?, ?)`,
  ).run(NOW, NOW);
  assert.throws(
    () => db.prepare("UPDATE party_encounters SET mechanics_json = '{}' WHERE id = 'pe-raid'").run(),
    /CHECK constraint failed/,
    'mechanic state must be a JSON array',
  );

  db.prepare("DELETE FROM characters WHERE id = 'c1'").run();
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM raid_lockouts WHERE char_id = 'c1'").get() as { n: number }).n,
    0,
    'lockouts cascade with the character',
  );
  db.close();
});

test('a customization row is one per character, bounded and carried away with it', () => {
  const db = fresh();
  seedCharacter(db, 'c1', 'Aria');
  seedCharacter(db, 'c2', 'Bram');
  const insert = db.prepare(
    'INSERT INTO character_customization (character_id, customization_json, updated_at) VALUES (?, ?, ?)',
  );
  insert.run('c1', '{"hairStyle":"long"}', NOW);
  assert.throws(
    () => insert.run('c1', '{"hairStyle":"short"}', NOW),
    /UNIQUE constraint failed|PRIMARY KEY/,
    'one look per character',
  );
  assert.throws(() => insert.run('c2', '', NOW), /CHECK constraint failed/, 'an empty look is not a look');
  assert.throws(
    () => insert.run('missing', '{"eyes":"round"}', NOW),
    /FOREIGN KEY constraint failed/,
    'a look belongs to a real character',
  );
  // Replacing the look keeps the row count at one: the Mirror overwrites.
  db.prepare(
    `INSERT INTO character_customization (character_id, customization_json, updated_at)
     VALUES ('c1', '{"hairStyle":"braided"}', ?)
     ON CONFLICT(character_id) DO UPDATE SET customization_json = excluded.customization_json`,
  ).run(NOW);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM character_customization').get() as { n: number }).n, 1);
  db.prepare("DELETE FROM characters WHERE id = 'c1'").run();
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM character_customization').get() as { n: number }).n,
    0,
    'the look goes with the character',
  );
  db.close();
});
