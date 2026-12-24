-- A recurring payout from a vault. Nothing here can move money: each run is a quote the owner signs.
CREATE TABLE schedules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vault        text NOT NULL,
  destination  text NOT NULL,
  recipient    text NOT NULL,
  -- What the recipient gets at least on each run, CCTP units.
  amount       numeric(78, 0) NOT NULL CHECK (amount > 0),
  every_days   integer NOT NULL CHECK (every_days IN (1, 7, 14, 30)),
  starts_on    date NOT NULL,
  ends_on      date CHECK (ends_on IS NULL OR ends_on >= starts_on),
  -- No run may take the schedule's paid total past this, CCTP units.
  max_total    numeric(78, 0) NOT NULL CHECK (max_total >= amount),
  -- Cash only unless the owner opted in to credit and sales when they made the schedule.
  allow_credit boolean NOT NULL DEFAULT false,
  memo         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX schedules_by_vault ON schedules (vault, created_at DESC);

-- A run is a schedule and a UTC due date. Its quote is claimed here before the payment is sent,
-- so two quotes for the same run can never both be paid.
CREATE TABLE schedule_runs (
  schedule_id  uuid NOT NULL REFERENCES schedules (id),
  due_on       date NOT NULL,
  quote_id     uuid NOT NULL UNIQUE REFERENCES quotes (id),
  claimed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (schedule_id, due_on)
);
