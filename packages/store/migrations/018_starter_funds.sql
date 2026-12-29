-- Testnet XLM Veltrin's fee account sends once to each passkey account its relay deployed, so a
-- visitor without a wallet can deposit, borrow and pay. Booked before it is built, keyed by the
-- account so a retry or a second tab never sends twice, given its transaction before it is sent, and
-- settled once the ledger has it. A booking whose transaction never landed is deleted, and only then
-- can the account be sent to again.
CREATE TABLE starter_funds (
  account     text PRIMARY KEY,
  -- XLM in stroops.
  amount      bigint NOT NULL CHECK (amount > 0),
  booked_at   timestamptz NOT NULL,
  tx          text UNIQUE,
  valid_until timestamptz CHECK ((tx IS NULL) = (valid_until IS NULL)),
  ledger      integer,
  -- The network fee the ledger charged for it, in stroops.
  fee         bigint,
  landed_at   timestamptz CHECK (landed_at IS NULL OR tx IS NOT NULL)
);
CREATE INDEX starter_funds_by_time ON starter_funds (booked_at);
