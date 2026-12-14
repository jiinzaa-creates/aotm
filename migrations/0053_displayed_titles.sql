-- Batch 101: The Titles You Wear ("Chosen, Not First-Earned"). A player may
-- choose up to three of the titles they own to wear on their sheet and card.
-- The owned list is unchanged; this column only records that choice.

-- +migrate up

ALTER TABLE characters ADD COLUMN displayed_titles_json TEXT NOT NULL DEFAULT '[]';

UPDATE meta SET value = '53' WHERE key = 'schema_version';

-- +migrate down

-- SQLite cannot drop columns cleanly in older versions; leave the column.

UPDATE meta SET value = '52' WHERE key = 'schema_version';