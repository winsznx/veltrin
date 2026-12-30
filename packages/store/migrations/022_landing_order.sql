-- Where on the ledger a payment landed at an invoice's address and where each allocation of that
-- address ran, as Stellar's transaction order id, the ledger in the high 32 bits. An allocation takes
-- the address's whole balance, so a payment that landed before one was already in it, whoever
-- reported it and when. Rows from before these columns, and payments on EVM chains, have none.
ALTER TABLE transfers ADD COLUMN delivered_position bigint;
ALTER TABLE allocations ADD COLUMN position bigint;
ALTER TABLE sweeps ADD COLUMN position bigint;
CREATE INDEX allocations_by_invoice ON allocations (invoice);
