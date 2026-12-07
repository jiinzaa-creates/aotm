-- Baseline schema for Age of the Multiverse (Milestone 1 feature set).
-- This file is immutable once applied: add a new numbered migration instead.

-- +migrate up

CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  active_char TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  name_lower TEXT NOT NULL UNIQUE,
  species TEXT NOT NULL,
  origin TEXT NOT NULL,
  background TEXT NOT NULL,
  alignment TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  gold INTEGER NOT NULL DEFAULT 0,
  power INTEGER NOT NULL DEFAULT 0,
  attr_json TEXT NOT NULL,
  hp INTEGER NOT NULL,
  energy INTEGER NOT NULL,
  stamina INTEGER NOT NULL,
  world_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  talent TEXT NOT NULL,
  physique TEXT NOT NULL,
  bloodline TEXT NOT NULL,
  potential REAL NOT NULL DEFAULT 1.0,
  faction TEXT,
  faction_rank INTEGER NOT NULL DEFAULT 0,
  faction_rep INTEGER NOT NULL DEFAULT 0,
  prestige INTEGER NOT NULL DEFAULT 0,
  skill_points INTEGER NOT NULL DEFAULT 1,
  attribute_points INTEGER NOT NULL DEFAULT 0,
  titles_json TEXT NOT NULL DEFAULT '[]',
  profession_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX idx_characters_user ON characters(user_id);
CREATE INDEX idx_characters_power ON characters(power DESC);

CREATE TABLE inventory (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  item_json TEXT NOT NULL,
  template_id TEXT NOT NULL DEFAULT '',
  slot TEXT,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1),
  listed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_inventory_char ON inventory(char_id, slot);
CREATE INDEX idx_inventory_template ON inventory(char_id, template_id);

CREATE TABLE abilities (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  ability_id TEXT NOT NULL,
  mastery INTEGER NOT NULL DEFAULT 0,
  uses INTEGER NOT NULL DEFAULT 0,
  learned_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_abilities_unique ON abilities(char_id, ability_id);

CREATE TABLE quests (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  quest_id TEXT NOT NULL,
  status TEXT NOT NULL,
  progress_json TEXT NOT NULL DEFAULT '{}',
  accepted_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE UNIQUE INDEX idx_quests_unique ON quests(char_id, quest_id);

CREATE TABLE discoveries (
  char_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  found_at INTEGER NOT NULL,
  PRIMARY KEY (char_id, location_id)
);

CREATE TABLE encounters (
  id TEXT PRIMARY KEY,
  char_id TEXT NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  state_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE world_bosses (
  id TEXT PRIMARY KEY,
  boss_id TEXT NOT NULL,
  world_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  hp INTEGER NOT NULL,
  max_hp INTEGER NOT NULL,
  phase INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  spawned_at INTEGER NOT NULL,
  respawn_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE boss_damage (
  boss_instance TEXT NOT NULL,
  char_id TEXT NOT NULL,
  damage INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (boss_instance, char_id)
);

CREATE TABLE market (
  id TEXT PRIMARY KEY,
  seller_char_id TEXT NOT NULL,
  seller_name TEXT NOT NULL,
  item_id TEXT NOT NULL UNIQUE,
  price INTEGER NOT NULL CHECK (price > 0),
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  buyer_char_id TEXT
);
CREATE INDEX idx_market_status ON market(status, created_at DESC);

CREATE TABLE chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  world_id TEXT,
  author_char_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  text TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_chat_channel ON chat(channel, at DESC);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor_char_id TEXT,
  event TEXT NOT NULL,
  detail_json TEXT NOT NULL
);
CREATE INDEX idx_audit_actor ON audit_log(actor_char_id, at DESC);

INSERT INTO meta (key, value) VALUES ('schema_version', '1') ON CONFLICT(key) DO NOTHING;

-- +migrate down

DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS chat;
DROP TABLE IF EXISTS market;
DROP TABLE IF EXISTS boss_damage;
DROP TABLE IF EXISTS world_bosses;
DROP TABLE IF EXISTS encounters;
DROP TABLE IF EXISTS discoveries;
DROP TABLE IF EXISTS quests;
DROP TABLE IF EXISTS abilities;
DROP TABLE IF EXISTS inventory;
DROP TABLE IF EXISTS characters;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS meta;
