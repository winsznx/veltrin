-- A schedule for a vault a smart account owns runs under one context rule on that account, which
-- Veltrin's scheduler key signs with the vault policy's PayOut limits on it, instead of a consent the
-- owner signs. The limits are kept as asked, and the rule id once the chain shows them.
ALTER TABLE schedules
  ADD COLUMN wallet              text,
  ADD COLUMN rule_id             integer,
  -- Stellar units: the most one run may burn, and the most it may allow Circle in fees.
  ADD COLUMN rule_max_amount     numeric(78, 0),
  ADD COLUMN rule_max_fee        numeric(78, 0),
  ADD COLUMN rule_period_seconds integer,
  ADD COLUMN rule_not_before     timestamptz,
  ADD CONSTRAINT schedules_rule_whole CHECK (
    (wallet IS NULL AND rule_max_amount IS NULL AND rule_max_fee IS NULL AND rule_period_seconds IS NULL AND rule_not_before IS NULL AND rule_id IS NULL)
    OR (wallet IS NOT NULL AND rule_max_amount > 0 AND rule_max_fee >= 0 AND rule_period_seconds > 0 AND rule_not_before IS NOT NULL)
  ),
  ADD CONSTRAINT schedules_rule_confirmed CHECK (wallet IS NULL OR confirmed_at IS NULL OR rule_id IS NOT NULL);
