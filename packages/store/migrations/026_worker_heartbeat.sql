-- When the settlement worker last said it was running, one row for all of them. The transfer events
-- can't say that, because the API writes some of them itself. Empty until a worker that writes it
-- starts, so an older worker keeps running beside it and only reads as not having checked in.
CREATE TABLE worker_heartbeat (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  at       timestamptz NOT NULL
);
