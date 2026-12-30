-- A delivered payment whose split kept failing for a day used to stop for a person, which took it out
-- of its invoice's total. It now stays delivered while the worker keeps trying. Payments that stopped
-- that way either get the sweep that split them since, or go back to waiting for their split.
WITH split AS (
  SELECT DISTINCT ON (t.id) t.id, s.tx, s.received, s.repaid, s.reserved, s.released
  FROM transfers t
  JOIN invoices i ON i.invoice = t.invoice
  JOIN sweeps s ON s.invoice_id = i.id AND s.settled_at IS NOT NULL AND s.received > 0 AND s.sent_at > t.state_since
  WHERE t.state = 'ACTION_REQUIRED' AND t.delivered IS NOT NULL AND t.allocation_tx IS NULL
  ORDER BY t.id, s.sent_at
), settled AS (
  UPDATE transfers t
  SET state = 'RECONCILED', state_since = now(), problem = NULL, allocation_tx = split.tx,
      allocation = jsonb_build_object('received', split.received::text, 'repaid', split.repaid::text, 'reserved', split.reserved::text, 'released', split.released::text)
  FROM split WHERE t.id = split.id
  RETURNING t.id, split.tx
)
INSERT INTO transfer_events (transfer_id, from_state, to_state, detail)
SELECT id, 'ACTION_REQUIRED', 'RECONCILED', jsonb_build_object('tx', tx, 'allocatedBy', 'the sweep') FROM settled;

WITH waiting AS (
  UPDATE transfers SET state = 'DELIVERY_CONFIRMED', state_since = now(), next_attempt_at = now(), failures = 0
  WHERE state = 'ACTION_REQUIRED' AND delivered IS NOT NULL AND allocation_tx IS NULL AND invoice IS NOT NULL
  RETURNING id
)
INSERT INTO transfer_events (transfer_id, from_state, to_state, detail)
SELECT id, 'ACTION_REQUIRED', 'DELIVERY_CONFIRMED', '{"retry": "its split is tried again"}' FROM waiting;
