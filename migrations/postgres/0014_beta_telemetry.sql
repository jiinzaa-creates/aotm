-- Beta telemetry. Mirrors the SQLite 0014 migration with a serial id and the
-- Postgres bigint timestamp type. No foreign keys: a deleted account must not
-- remove the milestone counts it already contributed to the funnel.
--
-- +migrate up

CREATE TABLE telemetry_event (
  id BIGSERIAL PRIMARY KEY,
  at BIGINT NOT NULL,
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
