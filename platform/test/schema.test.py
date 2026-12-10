from pathlib import Path
import sqlite3

migration_dir = Path(__file__).resolve().parents[1] / "migrations"
connection = sqlite3.connect(":memory:")
connection.execute("PRAGMA foreign_keys = ON")

migration_files = sorted(migration_dir.glob("[0-9][0-9][0-9][0-9]_*.sql"))
assert len(migration_files) >= 2, "Expected versioned core and portfolio migrations"
for migration in migration_files:
    connection.executescript(migration.read_text(encoding="utf-8"))

tables = {
    row[0]
    for row in connection.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    )
}
required = {
    "principals",
    "accounts",
    "account_identities",
    "account_memberships",
    "products",
    "plans",
    "subscriptions",
    "entitlements",
    "license_keys",
    "audit_events",
}
assert required.issubset(tables), f"Missing tables: {required - tables}"

expected_products = {
    "family-guard",
    "steel",
    "metreh",
    "utm",
    "tasbih",
    "games",
    "gps",
    "rtk",
    "earth",
    "topography",
    "rakat",
    "counter",
    "windows-doctor",
}
products = connection.execute(
    "SELECT product_key, lifecycle_status FROM products ORDER BY product_key"
).fetchall()
actual_product_keys = {key for key, _ in products}
assert actual_product_keys == expected_products, (
    f"Product catalog mismatch. Missing: {expected_products - actual_product_keys}; "
    f"unexpected: {actual_product_keys - expected_products}"
)
assert len(products) == 13, f"Expected 13 registered products, got {len(products)}"
assert all(status == "development" for _, status in products)

# One principal can belong to more than one personal/organization account.
connection.execute(
    "INSERT INTO principals (id, created_at, updated_at) VALUES ('p1', 'now', 'now')"
)
connection.execute(
    "INSERT INTO accounts (id, account_type, display_name, created_at, updated_at) "
    "VALUES ('a1', 'personal', 'Personal', 'now', 'now'), "
    "('a2', 'organization', 'Organization', 'now', 'now')"
)
connection.execute(
    "INSERT INTO account_memberships "
    "(account_id, principal_id, role, status, created_at, updated_at) "
    "VALUES ('a1', 'p1', 'owner', 'active', 'now', 'now'), "
    "('a2', 'p1', 'member', 'active', 'now', 'now')"
)
membership_count = connection.execute(
    "SELECT COUNT(*) FROM account_memberships WHERE principal_id = 'p1'"
).fetchone()[0]
assert membership_count == 2, "A user must be able to belong to multiple accounts"

# Identity ownership is unique across the central identity namespace.
connection.execute(
    "INSERT INTO account_identities "
    "(id, principal_id, provider, provider_subject, created_at) "
    "VALUES ('i1', 'p1', 'google', 'subject-1', 'now')"
)
try:
    connection.execute(
        "INSERT INTO account_identities "
        "(id, principal_id, provider, provider_subject, created_at) "
        "VALUES ('i2', 'p1', 'google', 'subject-1', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Duplicate external identity was accepted")

# Product plans and subscriptions must reference an existing product/plan pair.
connection.execute(
    "INSERT INTO plans "
    "(product_key, plan_code, display_name, created_at, updated_at) "
    "VALUES ('steel', 'free', 'Free', 'now', 'now')"
)
connection.execute(
    "INSERT INTO subscriptions "
    "(id, account_id, product_key, plan_code, status, created_at, updated_at) "
    "VALUES ('s1', 'a1', 'steel', 'free', 'active', 'now', 'now')"
)

# License secrets are represented by a unique hash, not the plaintext key.
connection.execute(
    "INSERT INTO license_keys "
    "(id, account_id, product_key, public_prefix, key_hash, created_at) "
    "VALUES ('l1', 'a1', 'steel', 'SAHROUD-ST', 'hash-1', 'now')"
)
try:
    connection.execute(
        "INSERT INTO license_keys "
        "(id, account_id, product_key, public_prefix, key_hash, created_at) "
        "VALUES ('l2', 'a2', 'steel', 'SAHROUD-ST', 'hash-1', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Duplicate license hash was accepted")


# Advertising manager schema must preserve account ownership through customer,
# contract, creative and campaign relationships.
ad_tables = {
    "ad_customers",
    "ad_contracts",
    "ad_creatives",
    "ad_campaigns",
    "ad_campaign_targets",
    "ad_renewal_events",
    "ad_audit_events",
}
assert ad_tables.issubset(tables), (
    f"Missing advertising tables: {ad_tables - tables}"
)

connection.execute(
    "INSERT INTO ad_customers "
    "(id, account_id, display_name, created_at, updated_at) "
    "VALUES ('ad-c1', 'a1', 'Test advertiser', 'now', 'now')"
)
connection.execute(
    "INSERT INTO ad_contracts "
    "(id, customer_id, contract_code, starts_at, ends_at, created_at, updated_at) "
    "VALUES ('ad-k1', 'ad-c1', 'TEST-001', '2026-01-01', '2026-02-01', 'now', 'now')"
)
connection.execute(
    "INSERT INTO ad_creatives "
    "(id, customer_id, title, r2_key, mime_type, byte_size, created_at, updated_at) "
    "VALUES ('ad-cr1', 'ad-c1', 'Test image', 'ads/a1/ad-cr1', "
    "'image/png', 1024, 'now', 'now')"
)
connection.execute(
    "INSERT INTO ad_campaigns "
    "(id, contract_id, creative_id, name, starts_at, ends_at, created_at, updated_at) "
    "VALUES ('ad-ca1', 'ad-k1', 'ad-cr1', 'Test campaign', "
    "'2026-01-01', '2026-02-01', 'now', 'now')"
)
campaign_status = connection.execute(
    "SELECT status FROM ad_campaigns WHERE id = 'ad-ca1'"
).fetchone()[0]
assert campaign_status == "draft", "New advertising campaigns must default to draft"

try:
    connection.execute(
        "INSERT INTO ad_campaigns "
        "(id, contract_id, creative_id, name, starts_at, ends_at, status, "
        "published_at, created_at, updated_at) "
        "VALUES ('ad-ca2', 'ad-k1', 'ad-cr1', 'Unapproved publish', "
        "'2026-01-01', '2026-02-01', 'published', 'now', 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign was published without approval metadata")

try:
    connection.execute(
        "INSERT INTO ad_contracts "
        "(id, customer_id, contract_code, starts_at, ends_at, created_at, updated_at) "
        "VALUES ('ad-k2', 'ad-c1', 'TEST-002', '2026-02-01', '2026-01-01', 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Contract with reversed dates was accepted")

try:
    connection.execute(
        "INSERT INTO ad_creatives "
        "(id, customer_id, title, r2_key, mime_type, byte_size, created_at, updated_at) "
        "VALUES ('ad-cr2', 'ad-c1', 'Invalid image', 'ads/a1/ad-cr2', "
        "'image/png', 0, 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Zero-byte creative was accepted")

try:
    connection.execute(
        "INSERT INTO ad_campaigns "
        "(id, contract_id, creative_id, name, starts_at, ends_at, created_at, updated_at) "
        "VALUES ('ad-ca3', 'missing-contract', 'ad-cr1', 'Orphan campaign', "
        "'2026-01-01', '2026-02-01', 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign with missing contract was accepted")



# Campaign ownership and lifecycle metadata must be enforced by the database,
# not only by future API handlers.
connection.execute(
    "INSERT INTO ad_customers "
    "(id, account_id, display_name, created_at, updated_at) "
    "VALUES ('ad-c2', 'a1', 'Second advertiser', 'now', 'now')"
)
connection.execute(
    "INSERT INTO ad_creatives "
    "(id, customer_id, title, r2_key, mime_type, byte_size, created_at, updated_at) "
    "VALUES ('ad-cr3', 'ad-c2', 'Other customer image', 'ads/a1/ad-cr3', "
    "'image/png', 1024, 'now', 'now')"
)
try:
    connection.execute(
        "INSERT INTO ad_campaigns "
        "(id, contract_id, creative_id, name, starts_at, ends_at, created_at, updated_at) "
        "VALUES ('ad-ca4', 'ad-k1', 'ad-cr3', 'Cross-customer creative', "
        "'2026-01-01', '2026-02-01', 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign accepted a creative owned by another customer")

try:
    connection.execute(
        "INSERT INTO ad_campaigns "
        "(id, contract_id, creative_id, name, starts_at, ends_at, status, "
        "approved_at, created_at, updated_at) "
        "VALUES ('ad-ca5', 'ad-k1', 'ad-cr1', 'Approval without actor', "
        "'2026-01-01', '2026-02-01', 'approved', 'now', 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Approved campaign without approver identity was accepted")

try:
    connection.execute(
        "INSERT INTO ad_campaigns "
        "(id, contract_id, creative_id, name, starts_at, ends_at, status, "
        "approved_by, approved_at, published_at, created_at, updated_at) "
        "VALUES ('ad-ca6', 'ad-k1', 'ad-cr1', 'Publication without actor', "
        "'2026-01-01', '2026-02-01', 'published', 'p1', 'now', 'now', 'now', 'now')"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Published campaign without publisher identity was accepted")

connection.execute(
    "INSERT INTO ad_campaigns "
    "(id, contract_id, creative_id, name, starts_at, ends_at, status, "
    "approved_by, approved_at, published_by, published_at, created_at, updated_at) "
    "VALUES ('ad-ca7', 'ad-k1', 'ad-cr1', 'Valid published campaign', "
    "'2026-01-01', '2026-02-01', 'published', 'p1', 'now', 'p1', 'now', 'now', 'now')"
)
assert connection.execute(
    "SELECT status FROM ad_campaigns WHERE id = 'ad-ca7'"
).fetchone()[0] == "published"



# UPDATE paths must enforce the same invariants as INSERT paths.
try:
    connection.execute(
        "UPDATE ad_campaigns SET creative_id = 'ad-cr3' WHERE id = 'ad-ca1'"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign update accepted another customer's creative")

try:
    connection.execute(
        "UPDATE ad_campaigns SET status = 'approved', approved_at = 'now' "
        "WHERE id = 'ad-ca1'"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign update approved without approver identity")

try:
    connection.execute(
        "UPDATE ad_campaigns SET status = 'published', approved_by = 'p1', "
        "approved_at = 'now', published_at = 'now' WHERE id = 'ad-ca1'"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign update published without publisher identity")

print("SAHROUD Central schema tests passed")


# Campaign review metadata is persisted separately from publication metadata.
review_columns = {
    row[1] for row in connection.execute("PRAGMA table_info(ad_campaigns)")
}
assert "review_reason" in review_columns, "Campaign review reason column is missing"
connection.execute(
    "UPDATE ad_campaigns SET status = 'pending_review' WHERE id = 'ad-ca1'"
)
connection.execute(
    "UPDATE ad_campaigns SET status = 'rejected', review_reason = 'Needs a compliant image' WHERE id = 'ad-ca1'"
)
assert connection.execute(
    "SELECT review_reason FROM ad_campaigns WHERE id = 'ad-ca1'"
).fetchone()[0] == "Needs a compliant image"
try:
    connection.execute(
        "UPDATE ad_campaigns SET review_reason = ? WHERE id = 'ad-ca1'",
        ("x" * 1001,)
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Campaign review reason exceeded its database limit")
assert connection.execute(
    "SELECT status, published_at FROM ad_campaigns WHERE id = 'ad-ca1'"
).fetchone() == ("rejected", None), "Review rejection must not publish a campaign"


# Platform-wide advertising operator grants are explicit and revocable.
assert "ad_platform_admins" in tables
platform_admin_columns = {row[1] for row in connection.execute("PRAGMA table_info(ad_platform_admins)")}
assert {"principal_id", "status", "granted_by", "granted_at", "revoked_at"}.issubset(platform_admin_columns)
connection.execute(
    "INSERT INTO ad_platform_admins (principal_id, status, granted_at) VALUES ('p1', 'active', 'now')"
)
try:
    connection.execute(
        "UPDATE ad_platform_admins SET status = 'revoked' WHERE principal_id = 'p1'"
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Revoked platform admin without revoked_at was accepted")
connection.execute(
    "UPDATE ad_platform_admins SET status = 'revoked', revoked_at = 'now' WHERE principal_id = 'p1'"
)
