-- Each rule on an account pays for one schedule, for good. The account gives every rule a new id and
-- never uses one again, so this covers cancelled schedules too. If two schedules already share a rule,
-- the first one confirmed is the one its owner set up, and the others go back to never confirmed.
UPDATE schedules later
SET confirmed_at = NULL, rule_id = NULL, cancelled_at = coalesce(later.cancelled_at, now())
WHERE later.rule_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM schedules first
    WHERE first.wallet = later.wallet AND first.rule_id = later.rule_id
      AND (first.confirmed_at, first.id) < (later.confirmed_at, later.id)
  );
CREATE UNIQUE INDEX schedules_rule_once ON schedules (wallet, rule_id);
