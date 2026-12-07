-- Party group play: invitations, shared encounters and rolled loot.
--
-- A shared encounter has exactly one row per party (`party_id` UNIQUE), so two
-- members cannot start two fights at once, and the enemy's hit points live in
-- that row rather than in each participant's encounter copy. Loot is never
-- inserted straight into an inventory: a drop becomes a `loot_rolls` row with the
-- characters who may win it, and the item is only written to an inventory when
-- that roll is awarded.

-- +migrate up

CREATE TABLE party_invites (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  inviter_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  invitee_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (inviter_char_id <> invitee_char_id),
  CHECK (expires_at > created_at)
);
-- One pending invitation per party and character: re-inviting refreshes the row
-- instead of stacking invitations.
CREATE UNIQUE INDEX idx_party_invites_pair ON party_invites(party_id, invitee_char_id);
CREATE INDEX idx_party_invites_invitee ON party_invites(invitee_char_id, expires_at);

CREATE TABLE party_encounters (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL UNIQUE REFERENCES parties(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('wild', 'boss')),
  world_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  enemy_id TEXT NOT NULL,
  hp INTEGER NOT NULL CHECK (hp >= 0),
  max_hp INTEGER NOT NULL CHECK (max_hp > 0),
  phase INTEGER NOT NULL DEFAULT 1 CHECK (phase >= 1),
  phase_name TEXT,
  telegraph TEXT,
  statuses_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(statuses_json)),
  ability_cooldowns_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(ability_cooldowns_json)),
  round INTEGER NOT NULL DEFAULT 1,
  log_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(log_json)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (hp <= max_hp)
);
CREATE INDEX idx_party_encounters_location ON party_encounters(world_id, location_id);

CREATE TABLE party_encounter_participants (
  encounter_id TEXT NOT NULL REFERENCES party_encounters(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  damage INTEGER NOT NULL DEFAULT 0 CHECK (damage >= 0),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (encounter_id, char_id)
);
-- A character fights one shared encounter at a time.
CREATE UNIQUE INDEX idx_party_participants_one_fight ON party_encounter_participants(char_id);

CREATE TABLE loot_rolls (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  encounter_id TEXT REFERENCES party_encounters(id) ON DELETE SET NULL,
  item_json TEXT NOT NULL CHECK (json_valid(item_json)),
  rule TEXT NOT NULL CHECK (rule IN ('need_greed', 'round_robin', 'leader')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'awarded', 'unclaimed')),
  winner_char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  CHECK ((status = 'awarded') = (winner_char_id IS NOT NULL)),
  CHECK (status = 'open' OR resolved_at IS NOT NULL)
);
CREATE INDEX idx_loot_rolls_party ON loot_rolls(party_id, status, created_at);
CREATE INDEX idx_loot_rolls_encounter ON loot_rolls(encounter_id);

-- Who may vote on a roll, fixed when the roll is created: joining the party
-- afterwards does not buy a share of loot that dropped before you arrived.
CREATE TABLE loot_roll_eligible (
  roll_id TEXT NOT NULL REFERENCES loot_rolls(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (roll_id, char_id)
);

CREATE TABLE loot_roll_votes (
  roll_id TEXT NOT NULL REFERENCES loot_rolls(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  choice TEXT NOT NULL CHECK (choice IN ('need', 'greed', 'pass')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (roll_id, char_id)
);

UPDATE meta SET value = '5' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS loot_roll_votes;
DROP TABLE IF EXISTS loot_roll_eligible;
DROP TABLE IF EXISTS loot_rolls;
DROP TABLE IF EXISTS party_encounter_participants;
DROP TABLE IF EXISTS party_encounters;
DROP TABLE IF EXISTS party_invites;

UPDATE meta SET value = '4' WHERE key = 'schema_version';
