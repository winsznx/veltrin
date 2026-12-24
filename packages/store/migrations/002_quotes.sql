-- A quote is shown once, and at most one of its plans becomes a transaction, used at most once.
CREATE TABLE quotes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault             text NOT NULL,
  owner             text NOT NULL,
  recipient         text NOT NULL,
  -- What the recipient must get at least, CCTP units.
  net               numeric(78, 0) NOT NULL,
  body              jsonb NOT NULL,
  valid_until       timestamptz NOT NULL,
  chosen_plan       text,
  transaction       text,
  transaction_hash  text UNIQUE,
  used_at           timestamptz,
  transfer_id       uuid REFERENCES transfers (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((chosen_plan IS NULL) = (transaction IS NULL) AND (transaction IS NULL) = (transaction_hash IS NULL))
);
