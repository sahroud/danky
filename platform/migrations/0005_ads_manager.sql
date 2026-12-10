-- SAHROUD CENTRAL migration 0005: advertising manager.
-- Metadata only: creative binaries require an explicitly configured and verified R2 bucket binding.
-- No R2 binding is currently configured; creative upload and public delivery remain disabled.
-- Publication is always manual; contract renewal is automatic when enabled.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ad_customers (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  display_name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_contracts (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES ad_customers(id),
  contract_code TEXT NOT NULL UNIQUE,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  price_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'IRR',
  renewal_mode TEXT NOT NULL DEFAULT 'automatic'
    CHECK (renewal_mode IN ('automatic', 'manual', 'none')),
  renewal_period_days INTEGER NOT NULL DEFAULT 30
    CHECK (renewal_period_days BETWEEN 1 AND 3660),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'expired', 'cancelled', 'suspended')),
  auto_renew_enabled INTEGER NOT NULL DEFAULT 1
    CHECK (auto_renew_enabled IN (0, 1)),
  next_renewal_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ends_at > starts_at)
);

CREATE TABLE IF NOT EXISTS ad_creatives (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES ad_customers(id),
  title TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image'
    CHECK (media_type IN ('image', 'video')),
  r2_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  width INTEGER,
  height INTEGER,
  click_url TEXT,
  alt_text TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_campaigns (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES ad_contracts(id),
  creative_id TEXT NOT NULL REFERENCES ad_creatives(id),
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'all'
    CHECK (scope IN ('all', 'selected')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_review', 'approved', 'published', 'paused', 'expired', 'rejected')),
  approved_by TEXT REFERENCES principals(id),
  approved_at TEXT,
  published_by TEXT REFERENCES principals(id),
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (ends_at > starts_at),
  CHECK (status <> 'published' OR (approved_at IS NOT NULL AND published_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS ad_campaign_targets (
  campaign_id TEXT NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  product_key TEXT NOT NULL REFERENCES products(product_key),
  page_path TEXT NOT NULL DEFAULT '/',
  placement_key TEXT NOT NULL DEFAULT 'default',
  priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 10000),
  PRIMARY KEY (campaign_id, product_key, page_path, placement_key)
);

CREATE TABLE IF NOT EXISTS ad_renewal_events (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES ad_contracts(id),
  previous_ends_at TEXT NOT NULL,
  new_ends_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('renewed', 'skipped', 'failed')),
  created_at TEXT NOT NULL,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS ad_audit_events (
  id TEXT PRIMARY KEY,
  actor_principal_id TEXT REFERENCES principals(id),
  customer_id TEXT REFERENCES ad_customers(id),
  contract_id TEXT REFERENCES ad_contracts(id),
  campaign_id TEXT REFERENCES ad_campaigns(id),
  event_type TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_customers_account_created
  ON ad_customers(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_contracts_customer_end
  ON ad_contracts(customer_id, ends_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_contracts_renewal
  ON ad_contracts(status, auto_renew_enabled, ends_at);
CREATE INDEX IF NOT EXISTS idx_ad_creatives_customer
  ON ad_creatives(customer_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_contract
  ON ad_campaigns(contract_id, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_status_dates
  ON ad_campaigns(status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_ad_targets_product_placement
  ON ad_campaign_targets(product_key, placement_key, page_path);
CREATE INDEX IF NOT EXISTS idx_ad_audit_created
  ON ad_audit_events(created_at DESC);
