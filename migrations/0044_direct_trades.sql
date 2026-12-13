-- Batch 56: direct trade, hand to hand.
--
-- One row is one two-sided swap. Nothing moves until both characters lock and
-- then confirm the same version of the offer. The offer itself is stored here as
-- gold plus a version; the rows are in `trade_items`, with the item JSON as it
-- stood when the row was offered, so the other side sees the exact instance.
--
-- `trade_members` is the one-open-trade guard: the primary key on `char_id`
-- makes a second open trade impossible even if two invites race. A settled,
-- declined, cancelled or expired trade removes both member rows, so history
-- stays in `trades` and `trade_items` while the characters are free again.
--
-- No gold, experience, item, appearance or counter column lives here. The swap
-- at the end reassigns existing inventory rows; it creates nothing.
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
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  expires_at INTEGER NOT NULL,
  settled_at INTEGER,
  CHECK (inviter_char_id <> invitee_char_id),
  -- A settled trade has a time, every other status has none.
  CHECK ((status = 'settled') = (settled_at IS NOT NULL))
);
CREATE INDEX idx_trades_inviter ON trades(inviter_char_id, created_at DESC);
CREATE INDEX idx_trades_invitee ON trades(invitee_char_id, created_at DESC);
CREATE INDEX idx_trades_open ON trades(status, expires_at);

-- One row per offered inventory row. `item_json` is a copy for display only;
-- settlement reads the inventory row again and moves it, so a changed or gone
-- row fails cleanly instead of being replaced by the copy.
CREATE TABLE trade_items (
  trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('inviter', 'invitee')),
  inventory_id TEXT NOT NULL,
  item_json TEXT NOT NULL CHECK (json_valid(item_json)),
  PRIMARY KEY (trade_id, inventory_id)
);
CREATE INDEX idx_trade_items_side ON trade_items(trade_id, side);

-- The one-open-trade guard. A character has at most one row, and the row names
-- the trade they are in.
CREATE TABLE trade_members (
  char_id TEXT PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  trade_id TEXT NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('inviter', 'invitee')),
  joined_at INTEGER NOT NULL CHECK (joined_at >= 0)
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
