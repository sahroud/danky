# SAHROUD Ad Manager — implementation checklist

This checklist tracks real implementation separately from design. An unchecked item is not implemented or verified.

## Repository baseline reviewed

- [x] Existing central D1 binding is `CORE_DB`.
- [x] Existing Firebase bearer-token verification and central identity resolution are available in `src/index.js`.
- [x] Existing advertising schema is in `migrations/0005_ads_manager.sql`; customer-to-contract and contract-to-campaign lookup indexes are included.
- [x] Existing central product registry is in `migrations/0001_core.sql`.
- [x] API includes account-scoped advertising overview, customer and contract read routes, plus authenticated customer and draft-contract creation routes.
- [x] Existing admin launcher remains intact; a separate Persian RTL advertising dashboard is available at `admin/ads.html`.
- [x] Existing Wrangler configuration does not declare an R2 bucket binding.

## Implementation — do not mark complete until tested

### Security and tenant boundaries
- [ ] Define the platform-operator permission model; do not assume account owner is a platform-wide admin.
- [ ] Scope every customer, contract, creative, campaign and audit query to an authorized account or explicit platform-operator grant.
- [x] Reject missing/invalid tokens through the existing Firebase verifier; require active principal, active membership and `owner`/`admin` role on advertising read and create endpoints.
- [x] Require explicit `X-SAHROUD-ACCOUNT` and verify membership in that exact account; never trust the header without a D1 membership check.
- [x] Validate customer ownership by selected account before contract creation; creative/product relationship validation remains pending.
- [x] Apply bounded JSON request-body parsing to customer and contract create endpoints; rate limits and upload limits remain pending.

### API
- [x] Read-only customer list endpoint: `GET /v1/ads/customers` (account-scoped).
- [x] Read-only contract list endpoint: `GET /v1/ads/contracts` (account-scoped).
- [x] Read-only overview endpoint: `GET /v1/ads/overview`.
- [x] Customer create API (account-scoped; bounded JSON body; field validation; audit event).
- [x] Contract create API (customer must belong to selected account; date/price/renewal validation; draft-only creation; audit event).
- [ ] Customer/contract update and cancellation.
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
- [x] Persian RTL dashboard with Google/Firebase sign-in, account selection, summary cards, customer list and contract list (`admin/ads.html`); tenant data is cleared on account switch, failed refresh and sign-out.
- [ ] Dashboard pending-review action queue.
- [x] Customer creation form wired to the account-scoped create API.
- [x] Draft-contract creation form wired to the account-scoped create API, with start/end date and auto-renew toggle.
- [x] Ignore late dashboard responses from a previous account/load so stale data cannot overwrite the current tenant view.
- [x] Prevent duplicate customer/contract form submissions while a request is in progress; only update the initiating account's UI after completion.
- [ ] Creative upload and preview.
- [ ] Campaign targeting: All products or selected products.
- [ ] Explicit approval and separate Publish button.
- [ ] Renewal history, campaign history and audit trail.
- [ ] Mobile RTL layout and Persian numeral/date presentation.

### Quality and release
- [ ] Unit tests for every remaining authorization and lifecycle rule (the account-scoped overview/customer/contract reads now have query-binding coverage).
- [x] Pure input-validation tests for customer and contract creation.
- [x] Isolated account authorization tests for owner/admin, member, missing membership, malformed account ID and missing D1.
- [x] Isolated D1 persistence tests verify account scoping, draft-only contract creation, audit batching, cross-account rejection and duplicate-contract rejection.
- [x] Account-scoped read-query tests verify the selected account is bound to every overview aggregate and to customer/contract list queries.
- [ ] Full live-D1 authenticated route integration tests remain required; the new read-query tests use isolated D1 mocks.
- [ ] Cross-account access tests for every resource type beyond the currently account-scoped customer/contract reads and their ownership validation.
- [ ] Delivery tests for all/selected scope and date boundaries.
- [ ] Renewal idempotency tests including repeated scheduled invocation.
- [ ] R2 upload rejection tests.
- [x] GitHub Actions run `48478879854` (run 368) on commit `96bb32c8575208ffdc33e11b8cbfc91c1ba75e49` completed successfully: 62 tests passed, 0 failed; central D1 migration/schema validation passed.
- [x] UI regression tests verify stale tenant data is cleared on account switch, failed refresh and sign-out, and late responses from older account loads are ignored.
- [x] UI regression tests verify customer/contract submit buttons are guarded against duplicate submissions and completion UI is scoped to the account that initiated the request.
- [x] Latest GitHub Actions push run `48479781562` (run 384) and pull-request run `48479788219` (run 385) for commit `9fbaca71d306c7ec47d11e49acfefb45cd3c667d` both completed successfully. In both runs, API/authentication tests and central D1 migration/constraint validation passed.
- [ ] Browser end-to-end test of the dashboard with a real Firebase Web App config.
- [ ] Verify D1 migration ledger before any production migration.
- [ ] Deploy Worker and static UI only after tests pass.
- [ ] Smoke-test production health, authenticated admin API and public delivery.
- [ ] Preserve rollback instructions and existing product routes.

## Current release status

Not production-ready. Three account-scoped read endpoints, authenticated customer and draft-contract creation, and a Persian RTL dashboard with customer/contract forms are committed on `feat/sahroud-ad-manager-ui`. The UI now also guards against duplicate form submissions and ignores late responses from earlier account/dashboard loads. The latest correction for a malformed escaped newline passed both push and pull-request CI runs (384 and 385); API/authentication tests and central D1 migration/constraint validation passed in both. The earlier confirmed run `48478879854` (run 368) recorded 62 passing tests and remains useful historical evidence, but is not the latest run. Full authenticated D1 mutation integration tests and a real browser sign-in smoke test remain required. The dashboard still requires the existing Firebase Web App public configuration and a browser sign-in smoke test. No production Worker deployment or remote D1 migration was performed. Customer/contract creation code is implemented in this branch but is not deployed to production; R2 binding, creative upload, campaign lifecycle, scheduled renewal job, and public ad-delivery endpoint remain unimplemented. Do not treat this branch as production functionality.
