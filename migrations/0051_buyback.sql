-- Batch 68: Buyback ("Sold by Mistake"). A short-lived merchant shelf of the
-- last things a character sold, so a misclick can be undone for exactly what
-- was paid. No profit loop: price_paid is the proceeds of the sale.
--
-- +migrate up

CREATE TABLE buyback (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_json TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty >= 1),
  price_paid INTEGER NOT NULL CHECK (price_paid >= 0),
  sold_at INTEGER NOT NULL CHECK (sold_at >= 0)
);
CREATE INDEX idx_buyback_char_sold ON buyback(char_id, sold_at DESC);

UPDATE meta SET value = '51' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_buyback_char_sold;
DROP TABLE IF EXISTS buyback;

UPDATE meta SET value = '50' WHERE key = 'schema_version';