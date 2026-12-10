# SAHROUD Ad Manager — implementation checklist

This checklist tracks real implementation separately from design. An unchecked item is not implemented or verified.

## Repository baseline reviewed

- [x] Existing central D1 binding is `CORE_DB`.
- [x] Existing Firebase bearer-token verification and central identity resolution are available in `src/index.js`.
- [x] Advertising schema is in `migrations/0005_ads_manager.sql`, with campaign integrity triggers in `migrations/0006_ads_campaign_integrity.sql` and bounded review-reason metadata in `migrations/0007_ads_campaign_review.sql`; triggers enforce same-customer creative ownership and approval/publication actor+timestamp metadata on inserts and updates.
- [x] Existing central product registry is in `migrations/0001_core.sql`.
- [x] API includes four account-scoped advertising read routes (overview, customers, contracts, campaigns), authenticated customer and draft-contract creation, and account-scoped campaign submit-for-review/approve/reject routes.
- [x] Existing admin launcher remains intact; a separate Persian RTL advertising dashboard is available at `admin/ads.html`.
- [x] Existing Wrangler configuration does not declare an R2 bucket binding.
- [x] Cloudflare dashboard review confirms the existing Worker currently has a D1 binding but no R2 bucket binding.
- [x] R2 onboarding reaches a billing checkout that requires billing-address details and authorization for monthly overage charges; user has not authorized or completed this subscription.

## Interim decision — R2 billing unavailable

- [x] Do not ask the user to enter fabricated billing details, borrow an address, or bypass provider eligibility/payment rules.
- [x] Keep production creative upload and public ad delivery disabled until a legitimate storage option is available and tested.
- [x] Assessed the existing repository/Pages layout: it contains the central admin UI and product source folders, but no reusable customer-upload or managed-asset pipeline. A manually committed static image can serve only as an administrator-managed demo asset; it is public, requires a Git commit/deploy, has no customer upload workflow, and does not expire automatically.
- [x] Do not put GitHub tokens or write credentials in browser code or public files.
- [ ] Reassess storage only when an account-eligible provider and its quotas, terms, access method and billing conditions are known.

## Implementation — do not mark complete until tested

### Security and tenant boundaries
- [x] Define a separate `ad_platform_admins` grant table (migration 0008); active grants authorize advertising endpoints only for an explicitly selected active account, independent of account membership. Grants are trusted-DB-admin provisioned and revocable; no browser self-service or automatic owner elevation.
- [x] Existing resource reads/mutations remain scoped to the explicitly selected account; platform-operator authorization is checked against an active grant and active account before the same account-scoped queries run.
- [x] Reject missing/invalid tokens through the existing Firebase verifier; require active principal, active membership and `owner`/`admin` role on advertising read and create endpoints.
- [x] Require explicit `X-SAHROUD-ACCOUNT` and verify membership in that exact account; never trust the header without a D1 membership check.
- [x] Validate customer ownership by selected account before contract creation; creative/product relationship validation remains pending.
- [x] Apply bounded JSON request-body parsing to customer and contract create endpoints; rate limits and upload limits remain pending.

### API
- [x] Read-only customer list endpoint: `GET /v1/ads/customers` (account-scoped).
- [x] Read-only contract list endpoint: `GET /v1/ads/contracts` (account-scoped).
- [x] Read-only overview endpoint: `GET /v1/ads/overview`.
- [x] Read-only campaign list endpoint: `GET /v1/ads/campaigns` (account-scoped), including review reason metadata.
- [x] Customer create API (account-scoped; bounded JSON body; field validation; audit event).
- [x] Contract create API (customer must belong to selected account; date/price/renewal validation; draft-only creation; audit event).
- [ ] Customer/contract update and cancellation.
- [ ] Creative upload-intent and upload-completion verification (blocked on a legitimate storage binding/provider).
- [ ] Campaign create/edit (blocked until a real creative storage path and metadata registration are implemented).
- [x] Separate approve/reject review action (approval does not publish; rejection requires a reason).
- [ ] Manual publish action remains blocked until creative storage and public delivery can be verified.
- [x] Reject action with required reason and audit event. [ ] Pause/archive actions.
- [ ] Public delivery endpoint with server-side eligibility filtering.
- [x] Success audit events for customer, contract and campaign submit/review mutations. [ ] Denied-mutation audit coverage.
- [ ] Scheduled idempotent contract renewal; the current auto-renew field stores the requested setting only and does not run renewals; no payment collection implied.

### Storage
- [ ] Confirm an account-eligible storage provider and exact bucket/binding name.
- [ ] Enforce JPEG/PNG/WebP allowlist and byte-size limits.
- [ ] Generate object keys server-side; verify uploaded object metadata.
- [ ] Provide controlled asset delivery; never expose bucket credentials or raw private object keys.
- [ ] Do not use D1 BLOB, browser local storage, Worker memory or data URLs for production creative binaries.

### Management UI
- [x] Persian RTL dashboard with Google/Firebase sign-in, account selection, summary cards, customer list and contract list (`admin/ads.html`); tenant data is cleared on account switch, failed refresh and sign-out.
- [x] Per-account campaign table exposes approve/reject actions for `pending_review` campaigns; rejection requires a reason, approval does not publish, and the dashboard refreshes after review. [ ] Global cross-account pending-review queue remains future work.
- [x] Customer creation form wired to the account-scoped create API.
- [x] Draft-contract creation form wired to the account-scoped create API, with start/end date and auto-renew setting; UI explicitly states the renewal scheduler is not yet implemented.
- [x] Ignore late dashboard responses from a previous account/load so stale data cannot overwrite the current tenant view.
- [x] Prevent duplicate customer/contract form submissions while a request is in progress; only update the initiating account's UI after completion.
- [ ] Creative upload and preview (blocked on storage provider).
- [ ] Campaign targeting: All products or selected products.
- [ ] Explicit approval and separate Publish button.
- [ ] Renewal history, campaign history and audit trail.
- [ ] Mobile RTL layout and Persian numeral/date presentation.

### Quality and release
- [x] Tests cover campaign review action validation, required rejection reason, unauthenticated route denial, approval-not-publication, and bounded review-reason database metadata. [ ] Full mutation authorization/concurrency integration tests remain required.
- [x] Pure input-validation tests for customer and contract creation.
- [x] Isolated account authorization tests for owner/admin, member, missing membership, malformed account ID and missing D1.
- [x] Isolated D1 persistence tests verify account scoping, draft-only contract creation, audit batching, cross-account rejection and duplicate-contract rejection.
- [x] Account-scoped read-query tests verify the selected account is bound to every overview aggregate and to customer/contract/campaign list queries.
- [ ] Full live-D1 authenticated route integration tests remain required; the new read-query tests use isolated D1 mocks.
- [ ] Cross-account access tests for every resource type beyond the currently account-scoped customer/contract reads and their ownership validation.
- [ ] Delivery tests for all/selected scope and date boundaries.
- [ ] Renewal idempotency tests including repeated scheduled invocation.
- [ ] Storage upload rejection tests for invalid type, excessive size and metadata mismatch.
- [x] Latest GitHub Actions push run `48562637087` (run 469) and pull-request run `48562647889` (run 470) for commit `23625a37714b5438a05c022fca58919eb052fe9f` both completed successfully; API/authentication tests and central D1 migration/constraint validation passed in both.
- [x] UI regression tests verify stale tenant data is cleared on account switch, failed refresh and sign-out, and late responses from older account loads are ignored.
- [x] UI regression tests verify customer/contract submit buttons are guarded against duplicate submissions and completion UI is scoped to the account that initiated the request.
- [x] Firebase auth-state regression test verifies tenant dashboard data and the active account are cleared when the session ends; push run 48495979739 (423) and pull-request run 48495984464 (424) passed for commit `c9e861118f4ca611c0b4869be0ab83155320d622`.
- [x] Worker route tests verify all four advertising read endpoints reject unauthenticated requests; push run 48500466763 (427) and pull-request run 48500476623 (428) passed for commit `b831ca7218989dcb808b353fc043c3bb85581b3b`.
- [x] API design documentation and checklist alignment commit `3f1f838b501f85d5c8d6a2d45d28bfb8991d9df7` passed push run `48500750473` and pull-request run `48500760563`.
- [ ] Browser end-to-end test of the dashboard with a real Firebase Web App config.
- [ ] Verify D1 migration ledger before any production migration.
- [ ] Deploy Worker and static UI only after tests pass.
- [ ] Smoke-test production health, authenticated admin API and public delivery.
- [ ] Preserve rollback instructions and existing product routes.

- [x] Campaign-integrity migration tests cover cross-customer creative rejection and require approver/publisher identity plus timestamps on insert and update.
- [x] Platform advertising operator grant tests cover active grant access and denial for ordinary members/revoked or absent grants; push and pull-request CI runs 469/470 passed for commit `23625a37714b5438a05c022fca58919eb052fe9f`.
- [x] Campaign review UI regression tests cover dynamically-created approve/reject controls, the account-scoped review endpoint, mandatory rejection reason and explicit separation from publication; push CI run 489 passed for commit `b830f4814a627ef440c7092b85f9eadbcebe557f`.

## Current release status

Not production-ready. Four account-scoped read endpoints, authenticated customer and draft-contract creation, and a Persian RTL dashboard with customer/contract forms are committed on `feat/sahroud-ad-manager-ui`. The UI guards against duplicate form submissions, ignores late responses from earlier account/dashboard loads, and clears tenant data when the Firebase session ends. The latest push and pull-request CI runs (469 and 470) passed for commit `23625a37714b5438a05c022fca58919eb052fe9f`, including API/authentication tests and central D1 migration/constraint validation. Full authenticated D1 mutation integration tests and a real browser sign-in smoke test remain required. The dashboard still requires the existing Firebase Web App public configuration and a browser sign-in smoke test. No production Worker deployment or remote D1 migration was performed. Cloudflare R2 is not activated: the dashboard currently shows no R2 binding, and the subscription checkout requires billing details plus overage authorization. No fabricated billing details or workaround will be used. Customer/contract creation code is implemented in this branch but is not deployed to production; creative upload, campaign creation/lifecycle, scheduled renewal job, and public ad-delivery endpoint remain unimplemented. Do not treat this branch as production functionality.


### Platform advertising operator (migration 0008)
- The new `ad_platform_admins` table stores a principal-level active/revoked grant with grantor/time and revocation time.
- `resolveAdsManagerAccount` permits an active platform operator to administer advertising for an explicitly supplied active account; account owners/admins retain their existing account-only access.
- The grant is not self-service. Provision only after identity verification through trusted database administration; never infer it from account ownership. This role does not grant access to Family Guard or other product operational data.
- This is authorization groundwork only: a platform-wide account directory, global review queue and UI controls remain future work.

- [x] UI regression tests distinguish the stored auto-renew preference from actual scheduled renewal; the form and contract list no longer imply that a renewal scheduler is live.

- [x] Repository inspection found no existing reusable customer media upload service; GitHub Pages/static assets are unsuitable as production customer upload storage. Keep customer upload and public delivery blocked pending a legitimate storage provider/binding.

### Follow-up repository audit (2026-12-10)
- [x] Verified campaign review request contract against the Worker: `action` accepts only `approve` or `reject`; rejection requires a non-empty reason (maximum 1000 characters). The UI sends the matching `{ action, reason }` body.
- [x] Verified review persistence is account-scoped and writes approval identity/time or rejection reason; approval transitions only to `approved`, never to `published`.
- [x] Verified there is no `POST /v1/ads/campaigns/{id}/publish` handler yet; the route currently returns method-not-allowed. Do not expose a publish control until the publication handler and its contract, creative, date, and audit checks are implemented.
- [x] Re-scanned repository code for reusable image/media upload and R2 integrations. No customer creative upload service or configured R2 integration was found. Existing ad-related CSS in the step-by-step app is presentation styling only, not a shared delivery or upload service; do not treat it as reusable storage infrastructure.
- [x] Push CI run 499 completed successfully for the current Ad Manager branch head at the time of this audit. PR #6 remains open and draft; no merge, production Worker deployment, or remote D1 migration was performed.
- [ ] Select and approve a secure object-storage provider/binding before implementing customer image upload. Do not store customer binaries in GitHub Pages or embed them in D1 as a substitute.
- [ ] Implement manual publication only after storage is available; enforce active contract, approved creative, valid campaign dates, account ownership, and an audit event atomically.
