-- Batch 58: guild and party chat. Your people, your channel.
--
-- The chat table already held global and local lines. A guild or party line
-- needs the id of the guild or party it was spoken in, so `scope_id` carries
-- that. Global and local lines keep `scope_id` NULL: their scope is the whole
-- game or one world, both of which the `channel` and `world_id` columns already
-- name.
--
-- The server decides the scope from the sender's current membership at send
-- time. A client names a channel, never a scope id, so a forged id cannot post
-- into another guild or party.
--
-- +migrate up

ALTER TABLE chat ADD COLUMN scope_id TEXT;
CREATE INDEX idx_chat_scope ON chat(channel, scope_id, id DESC);

UPDATE meta SET value = '46' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_chat_scope;
ALTER TABLE chat DROP COLUMN scope_id;

UPDATE meta SET value = '45' WHERE key = 'schema_version';
