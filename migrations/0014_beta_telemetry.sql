-- Beta telemetry: one append-only row per player milestone.
--
-- The row carries an event name, an optional character and account reference and
-- a small bounded property bag. There is deliberately no name, e-mail, IP or
-- free text, so a beta export is behaviour counts, not personal data. Rows older
-- than TELEMETRY_RETENTION_DAYS are deleted by the server's sweeper.
--
-- +migrate up

CREATE TABLE telemetry_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 32),
  char_ref TEXT,
  user_ref TEXT,
  props_json TEXT NOT NULL DEFAULT '{}' CHECK (length(props_json) <= 512)
);

CREATE INDEX idx_telemetry_event_name_at ON telemetry_event(name, at);
CREATE INDEX idx_telemetry_event_user_at ON telemetry_event(user_ref, at);
CREATE INDEX idx_telemetry_event_at ON telemetry_event(at);

UPDATE meta SET value = '14' WHERE key = 'schema_version';

-- +migrate down

DROP INDEX IF EXISTS idx_telemetry_event_at;
DROP INDEX IF EXISTS idx_telemetry_event_user_at;
DROP INDEX IF EXISTS idx_telemetry_event_name_at;
DROP TABLE IF EXISTS telemetry_event;

UPDATE meta SET value = '13' WHERE key = 'schema_version';
