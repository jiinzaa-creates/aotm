-- Batch 67: The Spoils Record. Persisted need/greed roll values, a persisted
-- round-robin cursor, and the indexes the spoils reader needs. Starts now;
-- no backfill.
--
-- +migrate up

ALTER TABLE loot_rolls ADD COLUMN roll_values_json TEXT CHECK (roll_values_json IS NULL OR json_valid(roll_values_json));
ALTER TABLE parties ADD COLUMN loot_cursor_char_id TEXT REFERENCES characters(id) ON DELETE SET NULL;

CREATE INDEX idx_loot_roll_eligible_char ON loot_roll_eligible(char_id);
CREATE INDEX idx_loot_rolls_resolved ON loot_rolls(status, resolved_at);

UPDATE meta SET value = '50' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_loot_rolls_resolved;
DROP INDEX IF EXISTS idx_loot_roll_eligible_char;

ALTER TABLE parties DROP COLUMN loot_cursor_char_id;
ALTER TABLE loot_rolls DROP COLUMN roll_values_json;

UPDATE meta SET value = '49' WHERE key = 'schema_version';