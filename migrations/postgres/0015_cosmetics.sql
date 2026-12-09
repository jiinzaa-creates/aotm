-- Cosmetics store. Mirrors the SQLite 0015 migration with bigint timestamps.
-- Ownership is per account and equipping is per character, exactly as on SQLite.
--
-- +migrate up

CREATE TABLE cosmetic_owned (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cosmetic_id TEXT NOT NULL CHECK (length(cosmetic_id) BETWEEN 1 AND 48),
  acquired_at BIGINT NOT NULL,
  price_paid INTEGER NOT NULL CHECK (price_paid >= 0),
  PRIMARY KEY (user_id, cosmetic_id)
);
CREATE INDEX idx_cosmetic_owned_user ON cosmetic_owned(user_id, acquired_at DESC);

CREATE TABLE cosmetic_equipped (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  slot TEXT NOT NULL CHECK (slot IN ('outfit', 'mount', 'vfx', 'frame')),
  cosmetic_id TEXT NOT NULL CHECK (length(cosmetic_id) BETWEEN 1 AND 48),
  equipped_at BIGINT NOT NULL,
  PRIMARY KEY (character_id, slot)
);

UPDATE meta SET value = '15' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS cosmetic_equipped;
DROP TABLE IF EXISTS cosmetic_owned;

UPDATE meta SET value = '14' WHERE key = 'schema_version';
