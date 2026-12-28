-- Every transaction Veltrin's fee account sent and paid the network fee for. Booked at the most it
-- may cost before it is sent, so two requests can't both pass a cap, and settled with what the
-- ledger charged. `contract` is the contract it calls or deploys, which the hourly caps count by.
CREATE TABLE sponsored (
  hash       text PRIMARY KEY,
  contract   text NOT NULL,
  max_fee    bigint NOT NULL,
  charged    bigint,
  sent_at    timestamptz NOT NULL,
  settled_at timestamptz
);
CREATE INDEX sponsored_by_time ON sponsored (sent_at);
CREATE INDEX sponsored_by_contract ON sponsored (contract, sent_at);
