-- Batch 101: The Titles You Wear ("Chosen, Not First-Earned"). Postgres mirror.

-- +migrate up

ALTER TABLE characters ADD COLUMN displayed_titles_json TEXT NOT NULL DEFAULT '[]';

UPDATE meta SET value = '53' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE characters DROP COLUMN IF EXISTS displayed_titles_json;

UPDATE meta SET value = '52' WHERE key = 'schema_version';