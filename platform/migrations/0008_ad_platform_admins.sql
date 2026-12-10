-- SAHROUD CENTRAL migration 0008: explicit platform-wide advertising operator grants.
-- Grants are provisioned/revoked only by trusted database administration; never by browser/API self-service.
-- This role grants access to advertising endpoints only, not product operational data.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ad_platform_admins (
  principal_id TEXT PRIMARY KEY REFERENCES principals(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  granted_by TEXT REFERENCES principals(id),
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK (
    (status = 'active' AND revoked_at IS NULL) OR
    (status = 'revoked' AND revoked_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_ad_platform_admins_status
  ON ad_platform_admins(status, granted_at DESC);
