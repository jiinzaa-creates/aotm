-- Batch 68: Buyback ("Sold by Mistake"). Postgres mirror of the SQLite migration.
--
-- +migrate up

CREATE TABLE buyback (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_json TEXT NOT NULL,
  qty BIGINT NOT NULL CHECK (qty >= 1),
  price_paid BIGINT NOT NULL CHECK (price_paid >= 0),
  sold_at BIGINT NOT NULL CHECK (sold_at >= 0)
);
CREATE INDEX idx_buyback_char_sold ON buyback(char_id, sold_at DESC);

UPDATE meta SET value = '51' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_buyback_char_sold;
DROP TABLE IF EXISTS buyback;

UPDATE meta SET value = '50' WHERE key = 'schema_version';