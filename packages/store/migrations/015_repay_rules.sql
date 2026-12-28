-- Automatic repayment for a vault a smart account owns: the owner's account rule that lets Veltrin's
-- scheduler key repay the vault's debt from its cash, up to a cap a period, through Veltrin's vault
-- policy. A row is asked for first, confirmed once the chain shows the rule, and removed once the
-- owner removes the rule. The chain's record is what the worker obeys; this only says where to look.
CREATE TABLE repay_rules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault          text NOT NULL,
  wallet         text NOT NULL,
  -- The most one repayment may take, USDC in Stellar's seven decimals.
  max_amount     numeric(78, 0) NOT NULL CHECK (max_amount > 0),
  period_seconds integer NOT NULL CHECK (period_seconds > 0),
  not_before     timestamptz NOT NULL,
  rule_id        integer,
  created_at     timestamptz NOT NULL DEFAULT now(),
  confirmed_at   timestamptz CHECK (confirmed_at IS NULL OR rule_id IS NOT NULL),
  removed_at     timestamptz
);
-- At most one live rule a vault, so the worker never repays twice for one vault in one period.
CREATE UNIQUE INDEX repay_rules_live ON repay_rules (vault) WHERE confirmed_at IS NOT NULL AND removed_at IS NULL;

-- Each repayment the worker sent under a rule, saved before it is sent and settled once it lands.
CREATE TABLE repayments (
  tx         text PRIMARY KEY,
  rule       uuid NOT NULL REFERENCES repay_rules (id),
  amount     numeric(78, 0) NOT NULL CHECK (amount > 0),
  sent_at    timestamptz NOT NULL DEFAULT now(),
  ledger     integer,
  status     text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'landed', 'failed'))
);
CREATE INDEX repayments_by_rule ON repayments (rule, sent_at DESC);
