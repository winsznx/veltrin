-- The vault's owner can stop a schedule by signing a second consent. A cancelled schedule keeps its
-- paid runs but is no longer listed or quoted.
ALTER TABLE schedules
  ADD COLUMN cancel_hash text,
  ADD COLUMN cancelled_at timestamptz;
