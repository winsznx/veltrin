-- An allocation the worker sent for an invoice address that held USDC no transfer followed in,
-- such as a straight USDC transfer on Stellar. Saved before it is sent, so a crash can't hide it,
-- and settled with what it moved once the ledger shows it, so the invoice can count the payment.
CREATE TABLE sweeps (
  tx          text PRIMARY KEY,
  invoice_id  uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  valid_until timestamptz NOT NULL,
  settled_at  timestamptz,
  received    numeric(78, 0),
  repaid      numeric(78, 0),
  reserved    numeric(78, 0),
  released    numeric(78, 0)
);
CREATE INDEX sweeps_by_invoice ON sweeps (invoice_id);
CREATE INDEX sweeps_unsettled ON sweeps (sent_at) WHERE settled_at IS NULL;
