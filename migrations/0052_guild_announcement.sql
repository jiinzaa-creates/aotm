-- Batch 70: The Guild Announcement ("The Notice on the Hall Door"). A single
-- pinned internal announcement on the guild, written by officers, read by every
-- member. No history, no replies, no reactions.
--
-- +migrate up

ALTER TABLE guilds ADD COLUMN announcement TEXT NOT NULL DEFAULT '' CHECK (length(announcement) <= 500);
ALTER TABLE guilds ADD COLUMN announcement_by TEXT;
ALTER TABLE guilds ADD COLUMN announcement_at INTEGER;

UPDATE meta SET value = '52' WHERE key = 'schema_version';

-- +migrate down

-- SQLite cannot drop columns cleanly in older versions; recreate is not worth
-- the risk for a down migration, so leave the columns in place.

UPDATE meta SET value = '51' WHERE key = 'schema_version';