-- Batch 70: The Guild Announcement ("The Notice on the Hall Door"). Postgres mirror.
--
-- +migrate up

ALTER TABLE guilds ADD COLUMN announcement TEXT NOT NULL DEFAULT '' CHECK (length(announcement) <= 500);
ALTER TABLE guilds ADD COLUMN announcement_by TEXT;
ALTER TABLE guilds ADD COLUMN announcement_at BIGINT;

UPDATE meta SET value = '52' WHERE key = 'schema_version';

-- +migrate down

ALTER TABLE guilds DROP COLUMN IF EXISTS announcement;
ALTER TABLE guilds DROP COLUMN IF EXISTS announcement_by;
ALTER TABLE guilds DROP COLUMN IF EXISTS announcement_at;

UPDATE meta SET value = '51' WHERE key = 'schema_version';