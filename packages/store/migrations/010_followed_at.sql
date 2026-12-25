-- When the worker registered a payout it found in the vault's events and began following it.
-- Payouts registered before this column existed get the time of their first step after the burn,
-- which the worker took within seconds of registering them.
ALTER TABLE transfers ADD COLUMN followed_at timestamptz;
UPDATE transfers t SET followed_at = (
  SELECT min(e.at) FROM transfer_events e WHERE e.transfer_id = t.id AND e.to_state <> 'SOURCE_SUBMITTING'
) WHERE t.made_outside_app;
