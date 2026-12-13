-- Batch 54: the notice board.
--
-- One row is one thing the server wants to tell one character: who asked you to
-- join, what sold, which trade reached a new tier, which war closed. Only the
-- server writes here; there is no client route that creates a notice, and the
-- kinds are a closed list in `server/content/notices.ts`.
--
-- `dedupe_key` is the guard against saying the same thing twice: a world that
-- opens once a day, an invitation that is refreshed, an achievement that is
-- settled again all write at most one row per character. It is null for a
-- notice that may repeat, and the partial unique index then does nothing.
--
-- `read_at` is the only mutable column. A notice is deleted by the prune (old
-- first, read before unread, never a live invitation) or by the 30-day expiry.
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
  read_at INTEGER NULL,
  created_at INTEGER NOT NULL CHECK (created_at >= 0)
);

CREATE INDEX idx_notices_char_created ON notices(character_id, created_at DESC);

CREATE UNIQUE INDEX idx_notices_char_dedupe ON notices(character_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

UPDATE meta SET value = '43' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS notices;

UPDATE meta SET value = '42' WHERE key = 'schema_version';
