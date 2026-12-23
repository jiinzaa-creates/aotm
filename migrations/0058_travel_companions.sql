-- Travel companions: per-character earned travel companions.
--
-- One row per owned travel companion. The active companion is a flag on the
-- owned row, with a partial unique index allowing at most one active companion
-- per character. Existing characters start with no rows, so nothing changes
-- for them. Cosmetic mount ownership and equipment are untouched.
--
-- Rollback: yes. Drops the one table; existing characters, guests and cosmetic
-- mounts are untouched.

-- +migrate up

CREATE TABLE character_travel_companions (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  companion_id TEXT NOT NULL CHECK (length(companion_id) BETWEEN 1 AND 48),
  unlocked_at INTEGER NOT NULL CHECK (unlocked_at >= 0),
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  PRIMARY KEY (char_id, companion_id)
);

CREATE INDEX idx_character_travel_companions_char ON character_travel_companions (char_id);
CREATE UNIQUE INDEX idx_character_travel_companions_active ON character_travel_companions (char_id) WHERE active = 1;

UPDATE meta SET value = '58' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_character_travel_companions_active;
DROP INDEX IF EXISTS idx_character_travel_companions_char;
DROP TABLE IF EXISTS character_travel_companions;

UPDATE meta SET value = '57' WHERE key = 'schema_version';
