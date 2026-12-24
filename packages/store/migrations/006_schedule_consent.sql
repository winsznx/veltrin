-- A schedule is shown and its runs can be quoted only once the vault's owner has signed for it.
ALTER TABLE schedules
  ADD COLUMN consent_hash text,
  ADD COLUMN confirmed_at timestamptz;
