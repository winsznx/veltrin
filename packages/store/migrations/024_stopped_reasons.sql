-- Releasing a stopped transfer's lease used to wipe the reason it stopped for, so no receipt showed
-- one. The move that stopped it still has it.
UPDATE transfers t SET problem = (
  SELECT e.detail->>'problem' FROM transfer_events e
  WHERE e.transfer_id = t.id AND e.to_state = 'ACTION_REQUIRED' ORDER BY e.sequence DESC LIMIT 1
) WHERE t.state = 'ACTION_REQUIRED' AND t.problem IS NULL;
