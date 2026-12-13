-- Batch 56: direct trade. Postgres mirror of the SQLite file.
--
-- The same three tables and the same rules: one open trade per character, a
-- versioned offer, and inventory rows that are reassigned rather than copied.
-- Timestamps are bigint milliseconds; the lock and confirm flags are integers.
--
-- +migrate up

CREATE TABLE trades (
  id TEXT PRIMARY KEY,
  inviter_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  invitee_char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (
    status IN ('invited', 'open', 'locked', 'settled', 'declined', 'cancelled', 'expired')
  ),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  inviter_gold INTEGER NOT NULL DEFAULT 0 CHECK (inviter_gold >= 0),
  invitee_gold INTEGER NOT NULL DEFAULT 0 CHECK (invitee_gold >= 0),
  inviter_locked INTEGER NOT NULL DEFAULT 0 CHECK (inviter_locked IN (0, 1)),
  invitee_locked INTEGER NOT NULL DEFAULT 0 CHECK (invitee_locked IN (0, 1)),
  inviter_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (inviter_confirmed IN (0, 1)),
  invitee_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (invitee_confirmed IN (0, 1)),
  created_at BIGINT NOT NULL CHECK (created_at >= 0),
  updated_at BIGINT NOT NULL CHECK (updated_at >= created_at),
  expires_at BIGINT NOT NULL,
  settled_at BIGINT,
  CHECK (inviter_char_id <> invitee_char_id),
  CHECK ((status = 'settled') = (settled_at IS NOT NULL))
);
CREATE INDEX idx_trades_inviter ON trades(inviter_char_id, created_at DESC);
CREATE INDEX idx_trades_invitee ON trades(invitee_char_id, created_at DESC);
CREATE INDEX idx_trades_open ON trades(status, expires_at);

CREATE TABLE trade_items (
  trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('inviter', 'invitee')),
  inventory_id TEXT NOT NULL,
  item_json TEXT NOT NULL,
  PRIMARY KEY (trade_id, inventory_id)
);
CREATE INDEX idx_trade_items_side ON trade_items(trade_id, side);

CREATE TABLE trade_members (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('inviter', 'invitee')),
  joined_at BIGINT NOT NULL CHECK (joined_at >= 0)
);
CREATE INDEX idx_trade_members_trade ON trade_members(trade_id);

UPDATE meta SET value = '44' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_trade_members_trade;
DROP TABLE IF EXISTS trade_members;
DROP INDEX IF EXISTS idx_trade_items_side;
DROP TABLE IF EXISTS trade_items;
DROP INDEX IF EXISTS idx_trades_open;
DROP INDEX IF EXISTS idx_trades_invitee;
DROP INDEX IF EXISTS idx_trades_inviter;
DROP TABLE IF EXISTS trades;

UPDATE meta SET value = '43' WHERE key = 'schema_version';
