CREATE TABLE transfers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction           text NOT NULL CHECK (direction IN ('out', 'in')),
  speed               text NOT NULL CHECK (speed IN ('fast', 'standard')),
  source_domain       integer NOT NULL,
  destination_domain  integer NOT NULL,
  source_tx           text NOT NULL,
  -- After this moment a burn that is still missing can no longer land.
  source_valid_until  timestamptz,
  vault               text NOT NULL,
  -- The EVM address paid by an outgoing transfer, or the collection an incoming one lands in.
  recipient           text NOT NULL,
  invoice             bytea,
  -- CCTP units, six decimals. Known up front for outgoing, read from the burn for incoming.
  amount              numeric(78, 0),
  state               text NOT NULL DEFAULT 'SOURCE_SUBMITTING',
  nonce               text UNIQUE,
  message             text,
  attestation         text,
  destination_tx      text,
  delivered           numeric(78, 0),
  allocation_tx       text,
  allocation          jsonb,
  problem             text,
  failures            integer NOT NULL DEFAULT 0,
  state_since         timestamptz NOT NULL DEFAULT now(),
  next_attempt_at     timestamptz NOT NULL DEFAULT now(),
  lease_token         uuid,
  lease_until         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_domain, source_tx),
  CHECK (direction = 'in' OR amount IS NOT NULL)
);

CREATE INDEX transfers_due ON transfers (next_attempt_at)
  WHERE state NOT IN ('SOURCE_REJECTED', 'RECONCILED', 'ACTION_REQUIRED');

-- Append-only history. The receipt timeline and every measured duration come from here.
CREATE TABLE transfer_events (
  transfer_id  uuid NOT NULL REFERENCES transfers (id),
  sequence     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_state   text,
  to_state     text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}',
  at           timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX transfer_events_by_transfer ON transfer_events (transfer_id, sequence);
