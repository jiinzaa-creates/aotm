-- House names and a guestbook.
--
-- `houses.name` is empty until the owner chooses one; the service falls back to
-- the type name. One guestbook row per visitor per house, so a second note
-- replaces the first. Both sides cascade with their character.
--
-- +migrate up

ALTER TABLE houses ADD COLUMN name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 40);

CREATE TABLE house_guestbook (
  id TEXT PRIMARY KEY,
  house_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  visitor_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  visitor_name TEXT NOT NULL CHECK (length(visitor_name) BETWEEN 1 AND 64),
  note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 160),
  visited_at INTEGER NOT NULL,
  UNIQUE (house_char_id, visitor_char_id)
);

CREATE INDEX idx_house_guestbook_house ON house_guestbook (house_char_id, visited_at DESC);

UPDATE meta SET value = '20' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_house_guestbook_house;
DROP TABLE IF EXISTS house_guestbook;
ALTER TABLE houses DROP COLUMN name;

UPDATE meta SET value = '19' WHERE key = 'schema_version';
