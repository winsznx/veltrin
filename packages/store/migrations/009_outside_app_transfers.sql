-- A payout the owner signed outside the app, registered by the worker from the vault's PaidOut event
-- so it is followed to its mint like any other. Its burn landed before anyone registered it.
ALTER TABLE transfers ADD COLUMN made_outside_app boolean NOT NULL DEFAULT false;
