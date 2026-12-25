-- Monetization launch: purchase ledger, premium entitlements, Aether Shards,
-- Relic Banner gacha pity and pull log, and Ascendant Boost expiry.
--
-- `purchase_ledger.user_id` deliberately has no foreign key: the ledger is kept
-- for tax and accounting records after an account is deleted, and the account
-- identifier is cleared to NULL when that happens. Everything owned by the
-- account (shards, entitlements, boost, gacha rows) cascades with the account.
--
-- Rollback: yes. Drops every table this migration adds; purchases and premium
-- ownership are removed with it.

-- +migrate up

CREATE TABLE purchase_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  product_id TEXT NOT NULL CHECK (length(product_id) BETWEEN 1 AND 64),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  stripe_session_id TEXT NOT NULL UNIQUE CHECK (length(stripe_session_id) BETWEEN 1 AND 255),
  stripe_payment_intent TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'refunded', 'chargeback', 'failed')),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  paid_at INTEGER,
  refunded_at INTEGER,
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_purchase_ledger_user ON purchase_ledger (user_id, created_at DESC);
CREATE INDEX idx_purchase_ledger_payment_intent ON purchase_ledger (stripe_payment_intent);

CREATE TABLE premium_entitlement (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('founder', 'premium_pass')),
  product_id TEXT NOT NULL CHECK (length(product_id) BETWEEN 1 AND 64),
  season_id TEXT,
  source_ref TEXT NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 255),
  granted_at INTEGER NOT NULL CHECK (granted_at >= 0),
  revoked_at INTEGER
);
CREATE INDEX idx_premium_entitlement_user ON premium_entitlement (user_id, kind);
CREATE INDEX idx_premium_entitlement_source ON premium_entitlement (source_ref);

CREATE TABLE shard_account (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

CREATE TABLE shard_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL CHECK (delta <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 64),
  ref_type TEXT,
  ref_id TEXT,
  idempotency_key TEXT UNIQUE,
  created_at INTEGER NOT NULL CHECK (created_at >= 0)
);
CREATE INDEX idx_shard_ledger_user ON shard_ledger (user_id, created_at DESC);

CREATE TABLE gacha_pity (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  since_epic INTEGER NOT NULL DEFAULT 0 CHECK (since_epic >= 0),
  since_legendary INTEGER NOT NULL DEFAULT 0 CHECK (since_legendary >= 0),
  total_pulls INTEGER NOT NULL DEFAULT 0 CHECK (total_pulls >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

CREATE TABLE gacha_pull (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL CHECK (length(batch_id) BETWEEN 1 AND 64),
  slot INTEGER NOT NULL CHECK (slot >= 1),
  banner_id TEXT NOT NULL CHECK (length(banner_id) BETWEEN 1 AND 64),
  rarity TEXT NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
  reward_kind TEXT NOT NULL CHECK (reward_kind IN ('companion', 'cosmetic', 'item', 'attribute_points', 'gold', 'shards')),
  reward_id TEXT NOT NULL CHECK (length(reward_id) BETWEEN 1 AND 64),
  reward_amount INTEGER NOT NULL DEFAULT 1 CHECK (reward_amount > 0),
  duplicate INTEGER NOT NULL DEFAULT 0 CHECK (duplicate IN (0, 1)),
  shards_returned INTEGER NOT NULL DEFAULT 0 CHECK (shards_returned >= 0),
  seed TEXT NOT NULL CHECK (length(seed) BETWEEN 1 AND 64),
  cost_shards INTEGER NOT NULL CHECK (cost_shards >= 0),
  pity_epic INTEGER NOT NULL CHECK (pity_epic >= 0),
  pity_legendary INTEGER NOT NULL CHECK (pity_legendary >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0)
);
CREATE INDEX idx_gacha_pull_user ON gacha_pull (user_id, created_at DESC);

CREATE TABLE gacha_collectible (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  collectible_id TEXT NOT NULL CHECK (length(collectible_id) BETWEEN 1 AND 64),
  kind TEXT NOT NULL CHECK (kind IN ('companion', 'cosmetic')),
  acquired_at INTEGER NOT NULL CHECK (acquired_at >= 0),
  PRIMARY KEY (user_id, collectible_id)
);

CREATE TABLE account_boost (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL CHECK (expires_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

CREATE TABLE premium_pass_claim (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  season_id TEXT NOT NULL CHECK (length(season_id) BETWEEN 1 AND 16),
  tier INTEGER NOT NULL CHECK (tier >= 1),
  claimed_at INTEGER NOT NULL CHECK (claimed_at >= 0),
  PRIMARY KEY (user_id, season_id, tier)
);

UPDATE meta SET value = '59' WHERE key = 'schema_version';

-- +migrate down

DROP TABLE IF EXISTS premium_pass_claim;
DROP TABLE IF EXISTS account_boost;
DROP TABLE IF EXISTS gacha_collectible;
DROP INDEX IF EXISTS idx_gacha_pull_user;
DROP TABLE IF EXISTS gacha_pull;
DROP TABLE IF EXISTS gacha_pity;
DROP INDEX IF EXISTS idx_shard_ledger_user;
DROP TABLE IF EXISTS shard_ledger;
DROP TABLE IF EXISTS shard_account;
DROP INDEX IF EXISTS idx_premium_entitlement_source;
DROP INDEX IF EXISTS idx_premium_entitlement_user;
DROP TABLE IF EXISTS premium_entitlement;
DROP INDEX IF EXISTS idx_purchase_ledger_payment_intent;
DROP INDEX IF EXISTS idx_purchase_ledger_user;
DROP TABLE IF EXISTS purchase_ledger;

UPDATE meta SET value = '58' WHERE key = 'schema_version';
