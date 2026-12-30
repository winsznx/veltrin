-- A repayment is saved before it goes to the fee relay, and only the relay knows the hash it will land
-- with. So it's saved under a digest of the signed request, which the relay books its transaction with
-- too, and gets its hash from the relay's answer, or from the booking if the answer never came.
ALTER TABLE sponsored ADD COLUMN request text;
CREATE INDEX sponsored_by_request ON sponsored (request) WHERE request IS NOT NULL;

ALTER TABLE repayments DROP CONSTRAINT repayments_pkey;
ALTER TABLE repayments
  ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ADD COLUMN request text UNIQUE,
  ALTER COLUMN tx DROP NOT NULL,
  ADD CONSTRAINT repayments_tx UNIQUE (tx),
  ADD CONSTRAINT repayments_named CHECK (tx IS NOT NULL OR request IS NOT NULL);
