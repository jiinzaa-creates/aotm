-- World state and progression records.
--
-- Ownership rules:
--   * A world event is global content state; it is not owned by a character, so
--     no character deletion touches it. At most one event may be `active` per
--     world, enforced by a partial unique index, which makes "two invasions at
--     once" impossible even if two schedulers run.
--   * Achievement rows are per character. Achievement *definitions* live in the
--     content packs next to worlds and enemies, so adding an achievement stays a
--     content change; this table stores only progress and unlock/claim times and
--     dies with its character.
--   * Leaderboards are computed snapshots of characters. A board is a row in
--     `leaderboards`, its positions are rows in `leaderboard_entries`; deleting a
--     board (or rolling a season over) deletes its entries and never touches the
--     characters they reference.
--
-- Boards rank characters, so there is deliberately no guild scope or guild key
-- here: guild rankings need their own storage (a guild-owned entry row) and will
-- arrive as a new migration with the guild milestone rather than as an
-- unrepresentable enum value today.

-- +migrate up

CREATE TABLE world_events (
  id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL CHECK (length(event_key) BETWEEN 1 AND 64),
  world_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('world_boss', 'invasion', 'festival', 'season', 'anomaly')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'resolved', 'cancelled')),
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX idx_world_events_window ON world_events(status, starts_at);
CREATE INDEX idx_world_events_world ON world_events(world_id, starts_at DESC);
CREATE INDEX idx_world_events_key ON world_events(event_key, starts_at DESC);
CREATE UNIQUE INDEX idx_world_events_one_active ON world_events(world_id) WHERE status = 'active';

CREATE TABLE achievements (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL CHECK (length(achievement_id) BETWEEN 1 AND 64),
  category TEXT NOT NULL DEFAULT 'general' CHECK (
    category IN ('general', 'combat', 'exploration', 'economy', 'social', 'collection', 'seasonal')
  ),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0),
  target INTEGER NOT NULL CHECK (target > 0),
  unlocked_at INTEGER,
  claimed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- Progress is clamped at the target: the game never counts past completion.
  CHECK (progress <= target),
  -- An achievement is unlocked exactly when it has reached its target.
  CHECK ((unlocked_at IS NULL AND progress < target) OR (unlocked_at IS NOT NULL AND progress = target)),
  -- A reward can only be claimed after the unlock, so a claim can never pay for
  -- an achievement that was never earned.
  CHECK (claimed_at IS NULL OR (unlocked_at IS NOT NULL AND claimed_at >= unlocked_at))
);
CREATE UNIQUE INDEX idx_achievements_one_per_character ON achievements(char_id, achievement_id);
CREATE INDEX idx_achievements_unlocked ON achievements(char_id, unlocked_at DESC) WHERE unlocked_at IS NOT NULL;
CREATE INDEX idx_achievements_definition ON achievements(achievement_id, unlocked_at);

CREATE TABLE leaderboards (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL CHECK (key IN ('power', 'level', 'boss_damage', 'pvp_rating', 'achievements')),
  scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'world', 'season')),
  world_id TEXT NOT NULL DEFAULT '',
  season TEXT NOT NULL DEFAULT '',
  period_start INTEGER NOT NULL,
  period_end INTEGER,
  computed_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (scope <> 'world' OR world_id <> ''),
  CHECK (scope <> 'season' OR season <> ''),
  CHECK (period_end IS NULL OR period_end > period_start)
);
CREATE UNIQUE INDEX idx_leaderboards_identity ON leaderboards(key, scope, world_id, season, period_start);

CREATE TABLE leaderboard_entries (
  leaderboard_id TEXT NOT NULL REFERENCES leaderboards(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  score INTEGER NOT NULL,
  rank INTEGER NOT NULL CHECK (rank >= 1),
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json) AND json_type(detail_json) = 'object'),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (leaderboard_id, char_id)
);
CREATE UNIQUE INDEX idx_leaderboard_entries_rank ON leaderboard_entries(leaderboard_id, rank);
CREATE INDEX idx_leaderboard_entries_score ON leaderboard_entries(leaderboard_id, score DESC);

UPDATE meta SET value = '4' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS leaderboard_entries;
DROP TABLE IF EXISTS leaderboards;
DROP TABLE IF EXISTS achievements;
DROP TABLE IF EXISTS world_events;

UPDATE meta SET value = '3' WHERE key = 'schema_version';
