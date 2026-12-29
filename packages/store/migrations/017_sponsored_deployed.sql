-- The contract a sponsored deployment creates, so Veltrin knows which smart accounts its own fee
-- relay made, and so which accounts came through /start.
ALTER TABLE sponsored ADD COLUMN deployed text;
CREATE INDEX sponsored_by_deployed ON sponsored (deployed) WHERE deployed IS NOT NULL;
