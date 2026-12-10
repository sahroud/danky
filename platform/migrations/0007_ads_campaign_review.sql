-- SAHROUD CENTRAL migration 0007: campaign review reason.
-- The review lifecycle is administrative only; approval never publishes a campaign.
PRAGMA foreign_keys = ON;

ALTER TABLE ad_campaigns
  ADD COLUMN review_reason TEXT
  CHECK (review_reason IS NULL OR length(review_reason) <= 1000);
