CREATE TABLE IF NOT EXISTS astroday_unpack_open (
  season text NOT NULL,
  participant text NOT NULL,
  day smallint NOT NULL CHECK (day BETWEEN 1 AND 12),
  opened_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (season, participant, day)
);
