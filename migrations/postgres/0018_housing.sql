-- Player housing. Mirrors the SQLite 0018 migration with bigint timestamps.
--
-- +migrate up

CREATE TABLE houses (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  house_type TEXT NOT NULL CHECK (length(house_type) BETWEEN 1 AND 32),
  price_paid INTEGER NOT NULL CHECK (price_paid >= 0),
  purchased_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE house_furniture_owned (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  furniture_id TEXT NOT NULL CHECK (length(furniture_id) BETWEEN 1 AND 48),
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1),
  PRIMARY KEY (char_id, furniture_id)
);

CREATE TABLE house_furniture_placed (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL CHECK (slot >= 1 AND slot <= 12),
  furniture_id TEXT NOT NULL CHECK (length(furniture_id) BETWEEN 1 AND 48),
  placed_at BIGINT NOT NULL,
  PRIMARY KEY (char_id, slot)
);

CREATE TABLE house_storage (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  inventory_id TEXT NOT NULL,
  item_json TEXT NOT NULL,
  template_id TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty >= 1),
  stored_at BIGINT NOT NULL,
  PRIMARY KEY (char_id, inventory_id)
);

UPDATE meta SET value = '18' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS house_storage;
DROP TABLE IF EXISTS house_furniture_placed;
DROP TABLE IF EXISTS house_furniture_owned;
DROP TABLE IF EXISTS houses;

UPDATE meta SET value = '17' WHERE key = 'schema_version';
