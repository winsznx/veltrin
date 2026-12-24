-- An invoice is a request for one amount, paid into its own collection contract on Stellar.
-- Its terms never change after it is created. A different amount is a new invoice.
CREATE TABLE invoices (
  id          uuid PRIMARY KEY,
  vault       text NOT NULL,
  -- The 32 bytes the vault deploys the collection under, derived from the id.
  invoice     bytea NOT NULL UNIQUE,
  collection  text NOT NULL UNIQUE,
  -- What the payer is asked to send, CCTP units, six decimals.
  amount      numeric(78, 0) NOT NULL CHECK (amount > 0),
  title       text NOT NULL,
  due_on      date,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invoices_by_vault ON invoices (vault, created_at DESC);
CREATE INDEX transfers_by_vault ON transfers (vault, created_at DESC);
CREATE INDEX transfers_by_invoice ON transfers (invoice) WHERE invoice IS NOT NULL;

-- Payments the demo payer made from its own test funds, so a daily cap can be kept. A row is
-- reserved before the payer sends, and gets its burn's hash once the burn is sent.
CREATE TABLE demo_payments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  uuid NOT NULL REFERENCES invoices (id),
  source_tx   text UNIQUE,
  amount      numeric(78, 0) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
