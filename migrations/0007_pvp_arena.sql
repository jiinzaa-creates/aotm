-- PvP arena: seasonal ratings, asynchronous defense teams, live matches,
-- hidden actions, pair history and idempotent payouts.
--
-- A match stores both fighters in `state_json`; the rows here are the durable
-- identity, participants and accounting around it. Rating and reward changes
-- are written in the same transaction that finishes the match, and
-- `pvp_payouts` is the unique key that makes a repeated finish pay nothing.

-- +migrate up

CREATE TABLE pvp_ratings (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  season TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 1000 CHECK (rating >= 100),
  peak INTEGER NOT NULL DEFAULT 1000 CHECK (peak >= 100),
  wins INTEGER NOT NULL DEFAULT 0 CHECK (wins >= 0),
  losses INTEGER NOT NULL DEFAULT 0 CHECK (losses >= 0),
  streak INTEGER NOT NULL DEFAULT 0,
  rated_matches INTEGER NOT NULL DEFAULT 0 CHECK (rated_matches >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (char_id, season)
);
CREATE INDEX idx_pvp_ratings_season ON pvp_ratings(season, rating DESC);

CREATE TABLE pvp_defense_teams (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  season TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json) AND json_type(snapshot_json) = 'object'),
  power INTEGER NOT NULL CHECK (power >= 0),
  tactics TEXT NOT NULL CHECK (tactics IN ('aggressive', 'balanced', 'defensive')),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_pvp_defense_rating ON pvp_defense_teams(season, power DESC);

CREATE TABLE pvp_matches (
  id TEXT PRIMARY KEY,
  season TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('async', 'live')),
  status TEXT NOT NULL CHECK (status IN ('active', 'finished', 'forfeit', 'expired')),
  attacker_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  defender_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  attacker_rating INTEGER NOT NULL,
  defender_rating INTEGER NOT NULL,
  seed TEXT NOT NULL,
  state_json TEXT NOT NULL CHECK (json_valid(state_json) AND json_type(state_json) = 'object'),
  winner_char_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
  attacker_delta INTEGER NOT NULL DEFAULT 0,
  defender_delta INTEGER NOT NULL DEFAULT 0,
  rated INTEGER NOT NULL DEFAULT 1 CHECK (rated IN (0, 1)),
  created_at INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  last_action_at INTEGER NOT NULL,
  turn_deadline INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK (attacker_char_id <> defender_char_id)
);
CREATE INDEX idx_pvp_matches_attacker ON pvp_matches(attacker_char_id, finished_at);
CREATE INDEX idx_pvp_matches_defender ON pvp_matches(defender_char_id, finished_at);
CREATE INDEX idx_pvp_matches_season ON pvp_matches(season, finished_at);
-- One active match per character, whichever side they are on.
CREATE UNIQUE INDEX idx_pvp_one_active_attacker
  ON pvp_matches(attacker_char_id) WHERE status = 'active';
CREATE UNIQUE INDEX idx_pvp_one_active_defender
  ON pvp_matches(defender_char_id) WHERE status = 'active';

CREATE TABLE pvp_actions (
  match_id TEXT NOT NULL REFERENCES pvp_matches(id) ON DELETE CASCADE,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK (round >= 1),
  action_json TEXT NOT NULL CHECK (json_valid(action_json) AND json_type(action_json) = 'object'),
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, char_id, round)
);

CREATE TABLE pvp_pair_history (
  season TEXT NOT NULL,
  char_lo TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  char_hi TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  rated_matches INTEGER NOT NULL DEFAULT 0 CHECK (rated_matches >= 0),
  last_match_at INTEGER NOT NULL,
  PRIMARY KEY (season, char_lo, char_hi),
  CHECK (char_lo < char_hi)
);

-- `match_id` is the match id for match rewards and `season:<id>` for rollover
-- payouts, so the primary key is the single idempotency guard for both.
CREATE TABLE pvp_payouts (
  match_id TEXT NOT NULL,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('match', 'defense', 'season')),
  gold INTEGER NOT NULL DEFAULT 0 CHECK (gold >= 0),
  xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  paid_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, char_id, kind)
);

UPDATE meta SET value = '7' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS pvp_payouts;
DROP TABLE IF EXISTS pvp_pair_history;
DROP TABLE IF EXISTS pvp_actions;
DROP TABLE IF EXISTS pvp_matches;
DROP TABLE IF EXISTS pvp_defense_teams;
DROP TABLE IF EXISTS pvp_ratings;

UPDATE meta SET value = '6' WHERE key = 'schema_version';
