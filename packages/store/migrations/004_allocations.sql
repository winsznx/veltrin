-- One row per allocate transaction. Two payments that reach an invoice before it is allocated
-- are swept by one call, so their receipts share this row instead of each counting the split.
CREATE TABLE allocations (
  tx           text PRIMARY KEY,
  vault        text NOT NULL,
  invoice      bytea NOT NULL,
  received     numeric(78, 0) NOT NULL,
  repaid       numeric(78, 0) NOT NULL,
  reserved     numeric(78, 0) NOT NULL,
  released     numeric(78, 0) NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO allocations (tx, vault, invoice, received, repaid, reserved, released)
SELECT DISTINCT ON (allocation_tx) allocation_tx, vault, invoice,
       (allocation->>'received')::numeric, (allocation->>'repaid')::numeric,
       (allocation->>'reserved')::numeric, (allocation->>'released')::numeric
FROM transfers
WHERE allocation IS NOT NULL AND allocation_tx IS NOT NULL AND invoice IS NOT NULL
ORDER BY allocation_tx, created_at;
