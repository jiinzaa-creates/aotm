-- Dialogue progress for the Oracle vertical slice.
--
-- `character_dialogue_visits` records every node a character has seen: one row
-- per character, dialogue and node, so a re-visit only moves the timestamp.
-- `character_dialogue_state` keeps the node the character is standing on, so a
-- second start call resumes instead of jumping back to the root, plus the small
-- set of flags a choice can set. Both cascade with the character.
--
-- +migrate up

CREATE TABLE character_dialogue_visits (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  dialogue_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  visited_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, dialogue_id, node_id)
);

CREATE INDEX idx_dialogue_visits_char ON character_dialogue_visits (character_id, visited_at DESC);

CREATE TABLE character_dialogue_state (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  dialogue_id TEXT NOT NULL,
  current_node_id TEXT NOT NULL DEFAULT '',
  flags_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (character_id, dialogue_id)
);

UPDATE meta SET value = '24' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_dialogue_visits_char;
DROP TABLE IF EXISTS character_dialogue_state;
DROP TABLE IF EXISTS character_dialogue_visits;

UPDATE meta SET value = '23' WHERE key = 'schema_version';
