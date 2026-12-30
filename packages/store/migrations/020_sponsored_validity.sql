-- The end of each sponsored transaction's time bound. Until it passes, one the network never answered
-- for can still land, so its booking stays. After it, the relay reads what became of it.
ALTER TABLE sponsored ADD COLUMN valid_until timestamptz;
