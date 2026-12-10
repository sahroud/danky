-- SAHROUD CENTRAL migration 0006: strengthen advertising campaign integrity.
-- Enforce that a campaign uses a creative owned by the contract's customer.
-- Approval and publication states require actor and timestamp metadata.
PRAGMA foreign_keys = ON;

CREATE TRIGGER IF NOT EXISTS trg_ad_campaign_creative_customer_insert
BEFORE INSERT ON ad_campaigns
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1
  FROM ad_contracts c
  JOIN ad_creatives cr ON cr.id = NEW.creative_id
  WHERE c.id = NEW.contract_id
    AND c.customer_id = cr.customer_id
)
BEGIN
  SELECT RAISE(ABORT, 'campaign_contract_creative_customer_mismatch');
END;

CREATE TRIGGER IF NOT EXISTS trg_ad_campaign_creative_customer_update
BEFORE UPDATE OF contract_id, creative_id ON ad_campaigns
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1
  FROM ad_contracts c
  JOIN ad_creatives cr ON cr.id = NEW.creative_id
  WHERE c.id = NEW.contract_id
    AND c.customer_id = cr.customer_id
)
BEGIN
  SELECT RAISE(ABORT, 'campaign_contract_creative_customer_mismatch');
END;

CREATE TRIGGER IF NOT EXISTS trg_ad_campaign_approval_metadata_insert
BEFORE INSERT ON ad_campaigns
FOR EACH ROW
WHEN NEW.status IN ('approved', 'published')
  AND (NEW.approved_by IS NULL OR NEW.approved_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'campaign_approval_metadata_required');
END;

CREATE TRIGGER IF NOT EXISTS trg_ad_campaign_approval_metadata_update
BEFORE UPDATE OF status, approved_by, approved_at ON ad_campaigns
FOR EACH ROW
WHEN NEW.status IN ('approved', 'published')
  AND (NEW.approved_by IS NULL OR NEW.approved_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'campaign_approval_metadata_required');
END;

CREATE TRIGGER IF NOT EXISTS trg_ad_campaign_publication_metadata_insert
BEFORE INSERT ON ad_campaigns
FOR EACH ROW
WHEN NEW.status = 'published'
  AND (NEW.published_by IS NULL OR NEW.published_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'campaign_publication_metadata_required');
END;

CREATE TRIGGER IF NOT EXISTS trg_ad_campaign_publication_metadata_update
BEFORE UPDATE OF status, published_by, published_at ON ad_campaigns
FOR EACH ROW
WHEN NEW.status = 'published'
  AND (NEW.published_by IS NULL OR NEW.published_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'campaign_publication_metadata_required');
END;
