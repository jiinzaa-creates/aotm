-- Batch 58: guild and party chat. Postgres mirror of the SQLite file.
--
-- Same column, same rule: a guild or party line names its scope, and the
-- server fills it from the sender's membership. Global and local lines keep
-- NULL.
--
-- +migrate up

ALTER TABLE chat ADD COLUMN scope_id TEXT;
CREATE INDEX idx_chat_scope ON chat(channel, scope_id, id DESC);

UPDATE meta SET value = '46' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_chat_scope;
ALTER TABLE chat DROP COLUMN scope_id;

UPDATE meta SET value = '45' WHERE key = 'schema_version';
