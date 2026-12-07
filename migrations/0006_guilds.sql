-- Guilds: invitations, a shared bank, guild missions and permanent upgrades.
--
-- Milestone 3 created `guilds` and `guild_members` and nothing read them. This
-- migration adds what the guild service needs to run: who has been asked to
-- join, what the guild owns, what it is working toward, and what it has bought.
--
-- The rules that a CHECK can hold are held here (a positive quantity, a mission
-- that cannot be "complete" without a completion time, one invitation per guild
-- and character). The rules that need a count or a permission stay in
-- `server/game/guild.ts`, which is the only writer.

CREATE TABLE guild_invites (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  inviter_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  invitee_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (expires_at > created_at),
  -- Being asked twice refreshes the pending invitation instead of stacking one.
  UNIQUE (guild_id, invitee_char_id)
);
CREATE INDEX idx_guild_invites_invitee ON guild_invites(invitee_char_id, created_at DESC);

-- One row per deposited stack. `item_json` is the full instance the player put
-- in, so a withdrawal returns exactly what was deposited, affixes included.
CREATE TABLE guild_bank (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  item_json TEXT NOT NULL CHECK (json_valid(item_json)),
  qty INTEGER NOT NULL CHECK (qty > 0),
  deposited_by TEXT REFERENCES characters(id) ON DELETE SET NULL,
  deposited_at INTEGER NOT NULL
);
CREATE INDEX idx_guild_bank_guild ON guild_bank(guild_id, deposited_at);

-- The bank's own history: who moved what, when. Kept even if the character is
-- deleted (`char_name` is a snapshot), so a missing item has an answer.
CREATE TABLE guild_bank_log (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  char_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('deposit', 'withdraw', 'gold_deposit', 'gold_spend')),
  detail TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  at INTEGER NOT NULL
);
CREATE INDEX idx_guild_bank_log_guild ON guild_bank_log(guild_id, at DESC);

-- Guild missions are shared: every member moves the same progress bar. One row
-- per mission per guild, and a completed mission records when it finished.
CREATE TABLE guild_missions (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  mission_key TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  target INTEGER NOT NULL CHECK (target > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'complete')),
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  CHECK (status <> 'complete' OR completed_at IS NOT NULL),
  UNIQUE (guild_id, mission_key)
);
CREATE INDEX idx_guild_missions_guild ON guild_missions(guild_id, status, started_at);

-- Purchased upgrades, one row per upgrade with the level reached. The effects
-- are applied to `guilds.member_limit` and derived bank capacity by the service.
CREATE TABLE guild_upgrades (
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  upgrade_key TEXT NOT NULL,
  level INTEGER NOT NULL CHECK (level > 0),
  purchased_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, upgrade_key)
);

UPDATE meta SET value = '6' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS guild_upgrades;
DROP TABLE IF EXISTS guild_missions;
DROP TABLE IF EXISTS guild_bank_log;
DROP TABLE IF EXISTS guild_bank;
DROP TABLE IF EXISTS guild_invites;

UPDATE meta SET value = '5' WHERE key = 'schema_version';
