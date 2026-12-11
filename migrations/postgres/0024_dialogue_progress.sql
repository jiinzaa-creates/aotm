-- Dialogue progress for the Oracle vertical slice.
-- Mirrors the SQLite 0024 migration.
--
-- +migrate up

CREATE TABLE character_dialogue_visits (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  dialogue_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  visited_at BIGINT NOT NULL,
  PRIMARY KEY (character_id, dialogue_id, node_id)
);

CREATE INDEX idx_dialogue_visits_char ON character_dialogue_visits (character_id, visited_at DESC);

CREATE TABLE character_dialogue_state (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  dialogue_id TEXT NOT NULL,
  current_node_id TEXT NOT NULL DEFAULT '',
  flags_json TEXT NOT NULL DEFAULT '[]',
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (character_id, dialogue_id)
);

UPDATE meta SET value = '24' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_dialogue_visits_char;
DROP TABLE IF EXISTS character_dialogue_state;
DROP TABLE IF EXISTS character_dialogue_visits;

UPDATE meta SET value = '23' WHERE key = 'schema_version';
