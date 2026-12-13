-- Batch 54: the notice board. Postgres mirror of the SQLite file.
--
-- The same columns, the same rules: only the server writes, `dedupe_key` is
-- unique per character when it is set, and only `read_at` changes. Timestamps
-- are bigint milliseconds.
--
-- +migrate up

CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  action TEXT NULL,
  dedupe_key TEXT NULL,
  read_at BIGINT NULL,
  created_at BIGINT NOT NULL CHECK (created_at >= 0)
);

CREATE INDEX idx_notices_char_created ON notices(character_id, created_at DESC);

CREATE UNIQUE INDEX idx_notices_char_dedupe ON notices(character_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

UPDATE meta SET value = '43' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS notices;

UPDATE meta SET value = '42' WHERE key = 'schema_version';
