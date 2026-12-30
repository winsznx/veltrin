-- A payout made outside the app that the worker won't relay used to stop for good, so one Circle
-- delivered afterwards kept reading as needing a look. It now waits for whoever delivers it.
WITH waiting AS (
  UPDATE transfers SET state = 'ATTESTED', state_since = now(), next_attempt_at = now(), failures = 0
  WHERE state = 'ACTION_REQUIRED' AND made_outside_app AND delivered IS NULL AND attestation IS NOT NULL
    AND (problem LIKE 'this payout was made outside the app and is under%' OR problem LIKE 'the worker already relayed%')
  RETURNING id
)
INSERT INTO transfer_events (transfer_id, from_state, to_state, detail)
SELECT id, 'ACTION_REQUIRED', 'ATTESTED', '{"retry": "it waits for whoever delivers it"}' FROM waiting;
