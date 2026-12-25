-- The transactions the API built for an owner to sign. Kept here, not in one process's memory,
-- so a restart or a second API instance can still relay what the owner signed.
CREATE TABLE prepared_transactions (
  hash        text PRIMARY KEY,
  signer      text NOT NULL,
  label       text NOT NULL,
  valid_until timestamptz NOT NULL
);
CREATE INDEX prepared_transactions_expiry ON prepared_transactions (valid_until);
