# SAHROUD Ad Manager — implementation checklist

This checklist tracks real implementation separately from design. An unchecked item is not implemented or verified.

## Repository baseline reviewed

- [x] Existing central D1 binding is `CORE_DB`.
- [x] Existing Firebase bearer-token verification and central identity resolution are available in `src/index.js`.
- [x] Existing advertising schema is in `migrations/0005_ads_manager.sql`.
- [x] Existing central product registry is in `migrations/0001_core.sql`.
- [x] API currently exposes catalog/auth/me routes only; advertising routes are not present.
- [x] Existing admin page is a product launcher, not an advertising management UI.
- [x] Existing Wrangler configuration does not declare an R2 bucket binding.

## Implementation — do not mark complete until tested

### Security and tenant boundaries
- [ ] Define the platform-operator permission model; do not assume account owner is a platform-wide admin.
- [ ] Scope every customer, contract, creative, campaign and audit query to an authorized account or explicit platform-operator grant.
- [x] Reject missing/invalid tokens through the existing Firebase verifier; require active principal, active membership and `owner`/`admin` role on the new read endpoints.
- [x] Require explicit `X-SAHROUD-ACCOUNT` and verify membership in that exact account; never trust the header without a D1 membership check.
- [ ] Validate every referenced customer/contract/creative/product relationship server-side.
- [ ] Add rate limits and request-body limits to upload and write endpoints.

### API
- [x] Read-only customer list endpoint: `GET /v1/ads/customers` (account-scoped).
- [x] Read-only contract list endpoint: `GET /v1/ads/contracts` (account-scoped).
- [x] Read-only overview endpoint: `GET /v1/ads/overview`.
- [ ] Customer create/update.
- [ ] Contract create/update/cancel.
- [ ] Creative upload-intent and upload-completion verification.
- [ ] Campaign create/edit/submit-for-review.
- [ ] Separate approve and manual publish actions.
- [ ] Pause/reject/archive actions.
- [ ] Public delivery endpoint with server-side eligibility filtering.
- [ ] Audit events for successful and denied mutations.
- [ ] Scheduled idempotent contract renewal; no payment collection implied.

### Storage
- [ ] Confirm the exact existing Cloudflare R2 bucket and binding name before adding Wrangler configuration.
- [ ] Enforce JPEG/PNG/WebP allowlist and byte-size limits.
- [ ] Generate object keys server-side; verify uploaded object metadata.
- [ ] Provide controlled asset delivery; never expose bucket credentials or raw private object keys.

### Management UI
- [ ] Dashboard summary and pending-review queue.
- [ ] Customer register and customer detail.
- [ ] Contract editor with start/end date and auto-renew toggle.
- [ ] Creative upload and preview.
- [ ] Campaign targeting: All products or selected products.
- [ ] Explicit approval and separate Publish button.
- [ ] Renewal history, campaign history and audit trail.
- [ ] Mobile RTL layout and Persian numeral/date presentation.

### Quality and release
- [ ] Unit tests for every authorization and lifecycle rule.
- [ ] Cross-account access tests for every resource type.
- [ ] Delivery tests for all/selected scope and date boundaries.
- [ ] Renewal idempotency tests including repeated scheduled invocation.
- [ ] R2 upload rejection tests.
- [ ] Run test suite and lint/build in CI.
- [ ] Verify D1 migration ledger before any production migration.
- [ ] Deploy Worker and static UI only after tests pass.
- [ ] Smoke-test production health, authenticated admin API and public delivery.
- [ ] Preserve rollback instructions and existing product routes.

## Current release status

Not production-ready. Three account-scoped, read-only advertising API routes are committed on `feat/sahroud-ad-manager-ui`; they have not been executed against local or production D1 and have not been deployed. Customer/contract writes, R2 binding, live admin UI, scheduled renewal job, and public ad-delivery endpoint remain unimplemented. Do not treat this branch as production functionality.
