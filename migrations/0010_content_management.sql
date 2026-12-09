-- Content management: an admin role and a small, validated overlay over the
-- authored TypeScript content packs. The packs stay the source of structural
-- truth; this table stores only numeric balance fields that can be tuned live.
--
-- +migrate up

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'player'
  CHECK (role IN ('player', 'admin'));

CREATE TABLE content_tuning (
  kind TEXT NOT NULL CHECK (kind IN ('enemy', 'item', 'ability', 'raid')),
  content_id TEXT NOT NULL CHECK (length(content_id) BETWEEN 1 AND 64),
  field TEXT NOT NULL CHECK (length(field) BETWEEN 1 AND 64),
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, content_id, field)
);

CREATE INDEX idx_content_tuning_updated ON content_tuning(updated_at DESC);

UPDATE meta SET value = '10' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_content_tuning_updated;
DROP TABLE IF EXISTS content_tuning;
ALTER TABLE users DROP COLUMN role;
UPDATE meta SET value = '9' WHERE key = 'schema_version';
