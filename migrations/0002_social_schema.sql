-- Social structures: guilds, parties and friendships.
--
-- Leadership has exactly one home: `guilds.leader_char_id` and `parties.leader_char_id`.
-- The roster deliberately has no "leader" flag, so the two can never disagree about who
-- leads. The leader must also hold a roster row; that is a cross-table rule SQLite cannot
-- express, so the guild/party services enforce it in the same transaction that creates or
-- transfers leadership and test it there.
--
-- "One per character" is enforced twice, at both ends: a character can hold at most one
-- roster row (`char_id` UNIQUE) and own at most one guild (`leader_char_id` UNIQUE).
--
-- Size caps are enforced by triggers, not only by the column CHECK, because
-- "roster count <= guild/member limit" is a count comparison SQLite cannot put in a CHECK.

-- +migrate up

CREATE TABLE guilds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 3 AND 32),
  name_lower TEXT NOT NULL UNIQUE,
  tag TEXT NOT NULL CHECK (length(tag) BETWEEN 2 AND 5),
  tag_lower TEXT NOT NULL UNIQUE,
  motto TEXT NOT NULL DEFAULT '' CHECK (length(motto) <= 160),
  leader_char_id TEXT NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
  treasury INTEGER NOT NULL DEFAULT 0 CHECK (treasury >= 0),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  member_limit INTEGER NOT NULL DEFAULT 20 CHECK (member_limit BETWEEN 2 AND 100),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_guilds_xp ON guilds(xp DESC, created_at);

CREATE TABLE guild_members (
  guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  -- Ranks below leader. Leadership is stored once, on the guild row.
  rank TEXT NOT NULL DEFAULT 'member' CHECK (rank IN ('officer', 'member', 'recruit')),
  contributed_gold INTEGER NOT NULL DEFAULT 0 CHECK (contributed_gold >= 0),
  contributed_xp INTEGER NOT NULL DEFAULT 0 CHECK (contributed_xp >= 0),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, char_id)
);
-- One guild per character, enforced for every writer.
CREATE UNIQUE INDEX idx_guild_members_one_guild ON guild_members(char_id);
CREATE INDEX idx_guild_members_rank ON guild_members(guild_id, rank, joined_at);

CREATE TRIGGER trg_guild_members_capacity
BEFORE INSERT ON guild_members
WHEN (SELECT COUNT(*) FROM guild_members WHERE guild_id = NEW.guild_id) >=
     (SELECT member_limit FROM guilds WHERE id = NEW.guild_id)
BEGIN
  SELECT RAISE(ABORT, 'guild member limit reached');
END;

CREATE TABLE parties (
  id TEXT PRIMARY KEY,
  leader_char_id TEXT NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
  world_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  max_size INTEGER NOT NULL DEFAULT 4 CHECK (max_size BETWEEN 2 AND 12),
  loot_rule TEXT NOT NULL DEFAULT 'need_greed' CHECK (loot_rule IN ('need_greed', 'round_robin', 'leader')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'disbanded')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_parties_world ON parties(world_id, status, created_at DESC);

CREATE TABLE party_members (
  party_id TEXT NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (party_id, char_id)
);
-- A character can only be in one party at a time.
CREATE UNIQUE INDEX idx_party_members_one_party ON party_members(char_id);
CREATE INDEX idx_party_members_party ON party_members(party_id, joined_at);

CREATE TRIGGER trg_party_members_capacity
BEFORE INSERT ON party_members
WHEN (SELECT COUNT(*) FROM party_members WHERE party_id = NEW.party_id) >=
     (SELECT max_size FROM parties WHERE id = NEW.party_id)
BEGIN
  SELECT RAISE(ABORT, 'party is full');
END;

-- Friend requests and accepted friendships. `pair_low`/`pair_high` are generated
-- from the two character ids in a canonical order, so A→B and B→A collide on the
-- same unique index and a pair can never hold two rows.
CREATE TABLE friendships (
  id TEXT PRIMARY KEY,
  requester_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  addressee_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'blocked')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_at INTEGER NOT NULL,
  responded_at INTEGER,
  pair_low TEXT GENERATED ALWAYS AS (
    CASE WHEN requester_char_id < addressee_char_id THEN requester_char_id ELSE addressee_char_id END
  ) STORED,
  pair_high TEXT GENERATED ALWAYS AS (
    CASE WHEN requester_char_id < addressee_char_id THEN addressee_char_id ELSE requester_char_id END
  ) STORED,
  CHECK (requester_char_id <> addressee_char_id),
  CHECK (status <> 'pending' OR responded_at IS NULL)
);
CREATE UNIQUE INDEX idx_friendships_pair ON friendships(pair_low, pair_high);
CREATE INDEX idx_friendships_addressee ON friendships(addressee_char_id, status, created_at DESC);
CREATE INDEX idx_friendships_requester ON friendships(requester_char_id, status, created_at DESC);

UPDATE meta SET value = '2' WHERE key = 'schema_version';

-- +migrate down

DROP TRIGGER IF EXISTS trg_party_members_capacity;
DROP TRIGGER IF EXISTS trg_guild_members_capacity;
DROP TABLE IF EXISTS friendships;
DROP TABLE IF EXISTS party_members;
DROP TABLE IF EXISTS parties;
DROP TABLE IF EXISTS guild_members;
DROP TABLE IF EXISTS guilds;

UPDATE meta SET value = '1' WHERE key = 'schema_version';
