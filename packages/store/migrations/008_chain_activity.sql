-- Everything a followed vault published on Stellar, whether the app made the call or not.
CREATE TABLE vault_events (
  -- The RPC's event id, unique across the network.
  id       text PRIMARY KEY,
  vault    text NOT NULL,
  ledger   integer NOT NULL,
  tx_hash  text NOT NULL,
  name     text NOT NULL,
  topics   jsonb NOT NULL,
  data     jsonb NOT NULL,
  at       timestamptz NOT NULL
);

CREATE INDEX vault_events_by_vault ON vault_events (vault, name, at DESC);

-- Calls to a vault that reached the ledger and failed, read from the signer's history on Horizon.
-- A failed call publishes no contract events, so this is the only place they show.
CREATE TABLE vault_refusals (
  tx_hash   text PRIMARY KEY,
  vault     text NOT NULL,
  signer    text NOT NULL,
  by_owner  boolean NOT NULL,
  call      text NOT NULL,
  -- The ledger's result code, such as invokeHostFunctionTrapped.
  result    text NOT NULL,
  ledger    integer NOT NULL,
  at        timestamptz NOT NULL
);

CREATE INDEX vault_refusals_by_vault ON vault_refusals (vault, at DESC);

-- Where each reader stopped, so a restarted worker carries on instead of reading everything again.
CREATE TABLE chain_cursors (
  source      text PRIMARY KEY,
  position    text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
