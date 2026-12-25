-- Anyone may ask the API for an invoice, so an invoice is listed for its vault only once its
-- address is open on chain, which only the owner can do. Invoices made before this column
-- existed were all opened by the vault's owner, so they keep their place in the list.
ALTER TABLE invoices ADD COLUMN listed_at timestamptz;
UPDATE invoices SET listed_at = created_at;
CREATE INDEX invoices_listed_by_vault ON invoices (vault, created_at DESC) WHERE listed_at IS NOT NULL;
