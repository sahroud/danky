# SAHROUD Ad Manager — API and rollout design

Status: partially implemented design specification. The branch now contains account-scoped overview/customer/contract/campaign reads and authenticated customer plus draft-contract creation, with a Persian RTL dashboard. Creative upload, campaign creation, public delivery, scheduled renewal, real-browser sign-in, and production rollout remain unimplemented. A limited account-scoped campaign review lifecycle (draft submission, approve/reject) is implemented but cannot yet be reached from the dashboard because campaign creation and creative upload are blocked. This document describes the intended complete lifecycle; do not describe the service as operational until all release gates are verified.

## Decisions

- Campaign scope defaults to `all`; `selected` uses explicit product/page/placement targets.
- Contract renewal defaults to automatic, but only extends metadata. It must never charge a customer or claim payment succeeded without a configured payment provider and a confirmed provider transaction.
- Publishing is always a separate manual administrator action. Approval is not publication.
- Creative binaries belong in the existing Cloudflare R2 account when an approved storage binding is available; D1 stores metadata and object keys.
- Public delivery returns only currently published, approved, in-window campaigns. Draft, pending, rejected, paused and expired campaigns are never delivered.
- All timestamps are UTC ISO-8601.
- R2 subscription activation is currently blocked at Cloudflare's billing-address and overage-authorization checkout. Do not enter fabricated Iranian/foreign billing details, use another person's address, or authorize charges as a workaround.

## Interim storage policy while R2 billing is unavailable

- Keep creative upload and public delivery disabled. Do not store image binaries in D1, browser local storage, Worker memory, or data URLs.
- For development/demo only, a manager may add a small, approved test image as a normal static asset in the existing GitHub repository and deploy it through the already-established Pages workflow, after checking repository visibility and image licensing/privacy. This is a manual developer/manager process, not customer self-service and not a production upload API.
- Never put a GitHub personal access token or other write credential in browser JavaScript or a public repository.
- Do not claim that a GitHub static asset workflow provides secure customer uploads, private storage, automatic expiry/deletion, or scalable campaign asset management.
- Resume customer-facing upload only after a supported storage provider and its access method, quotas, terms, and billing requirements are verified. Prefer the existing Cloudflare account's R2 if it can be activated legitimately; otherwise evaluate a provider that the account owner can lawfully register and pay for.
- Campaign publication remains manual and disabled until creative storage, authorization, preview, approval, expiry, and delivery tests pass.

## Authentication and authorization

Use the existing Firebase ID-token verification and central identity resolution. Every management endpoint requires a bearer token, an active principal, and an active account membership. Only account roles `owner` and `admin` may manage advertising. Never trust a principal/account ID supplied by the browser; derive both from the verified token and membership query.

The initial operator model is account-scoped. A future platform-wide super-admin must use a separate explicit permission table; do not treat every account owner as a global operator.

## Proposed management endpoints

- [Implemented] `GET /v1/ads/overview` — account-scoped summary counts (renewal queue details remain pending).
- [Implemented] `GET|POST /v1/ads/customers` — list/create customers scoped to the authenticated account; update/cancel remain pending.
- [Partially implemented] `GET /v1/ads/contracts` and `POST /v1/ads/contracts` — list contracts and create draft contracts with account/customer checks; update/cancel remain pending.
- [Not implemented] `POST /v1/ads/creatives/upload-intent` — validate image MIME type and size, then issue a short-lived R2 upload URL and a random, server-generated object key.
- [Not implemented] `POST /v1/ads/creatives/complete` — verify the uploaded R2 object exists and matches the expected content type/size before inserting metadata.
- [Implemented: read-only] `GET /v1/ads/campaigns` — list campaigns with customer, contract and creative status context, constrained to the selected account. Campaign creation and state transitions remain unimplemented.
- [Not implemented] `POST /v1/ads/campaigns` — create a draft campaign; validate contract dates and selected product keys against the central product registry.
- [Not implemented] `POST /v1/ads/campaigns/:id/approve` — approve a campaign; record actor and timestamp. This must not publish.
- [Not implemented] `POST /v1/ads/campaigns/:id/publish` — manual publish only; require approved creative, active contract, active campaign window and valid scope. Record actor and timestamp.
- [Not implemented] `POST /v1/ads/campaigns/:id/pause` — pause a published campaign.
- [Not implemented] `GET /v1/ads/delivery?product_key=...&page_path=...&placement_key=...` — public, read-only delivery endpoint; filter only published and valid campaigns. For `all`, deliver across all non-retired products; for `selected`, require a matching target row.

All writes must use prepared D1 statements, validate input lengths/enums/URLs, and append an `ad_audit_events` row. Do not expose R2 object keys as public URLs.

## Lifecycle rules

1. Customer is active.
2. Contract is active and current.
3. Creative upload is verified; creative is approved.
4. Campaign is draft, then pending review, then approved.
5. A human explicitly publishes it; only then does it become eligible for delivery.
6. Pause, rejection, contract expiry, campaign end date, or customer suspension removes it from delivery immediately.

The public delivery query must independently enforce all eligibility conditions. UI visibility is not an authorization boundary.

## Automatic renewal

A scheduled Worker job may process due contracts in bounded batches. For each eligible contract, use a compare-and-set update (including the old `ends_at`) and insert one renewal event in the same D1 batch. Extend by `renewal_period_days` only when `auto_renew_enabled=1`, status is active, and no cancellation/suspension exists. Idempotency must be based on the contract ID and previous end timestamp. The renewal job does not publish campaigns and does not collect money.

## R2 safety

- Bind the existing R2 bucket only after its exact binding name is confirmed.
- Allow only approved image formats initially (JPEG, PNG, WebP); reject SVG and executable/HTML content.
- Enforce a conservative upload limit server-side.
- Generate object keys server-side; never accept arbitrary keys from clients.
- Use short-lived upload authorization and verify object metadata on completion.
- Serve through a controlled delivery route or signed URL; never expose bucket credentials.

## Migration and deployment gate

The current branch contains core migrations and advertising migrations `0005_ads_manager.sql`, `0006_ads_campaign_integrity.sql`, and `0007_ads_campaign_review.sql`. Migration 0007 adds the bounded `review_reason` field. Preserve numbering; do not renumber or rerun existing migrations. Verify the D1 migration ledger before any production migration. Do not run production migrations as part of a code-only change.

## Current branch implementation notes

- API routes currently implemented: `GET /v1/ads/overview`, `GET /v1/ads/customers`, `GET /v1/ads/contracts`, `GET /v1/ads/campaigns`, `POST /v1/ads/customers`, `POST /v1/ads/contracts`, `POST /v1/ads/campaigns/:id/submit-review`, and `POST /v1/ads/campaigns/:id/review`. Campaign creation, publication, pause, and public delivery remain disabled.
- Both POST routes require Firebase bearer authentication, explicit `X-SAHROUD-ACCOUNT`, active account membership and `owner`/`admin` role. Customer and contract data writes are batched with audit records; contract creation is draft-only.
- The dashboard at `platform/admin/ads.html` supports Firebase Google sign-in, account selection, summary, customer, contract and campaign lists, plus customer/draft-contract forms. It clears displayed tenant data before account switching, on failed refresh, and on sign-out to avoid stale cross-account information. It still needs Firebase public web-app configuration and a real-browser sign-in test.
- Automated tests cover unauthenticated access denial on advertising routes, owner/admin-only account authorization, tenant-scoped read queries, campaign review input validation, and confirmation that approval is not publication. Schema tests cover bounded review-reason metadata. These use mocked D1/auth contexts; they are not a live authenticated D1 integration test.
- Latest verified CI for documentation commit `07280213c913b7ab73ade99dc2538413858b1fed`: push run `48483393550` (run 392) and pull-request run `48483400231` (run 393); both completed successfully. These runs validate the branch workflow, but do not constitute a browser sign-in, R2 upload, production deployment, or production D1 migration.

## Required tests before release

- Missing/invalid token, suspended principal, inactive membership and member/billing roles are denied.
- Cross-account customer, contract, creative and campaign IDs cannot be read or changed.
- All-scope and selected-scope delivery behave correctly.
- Approval never publishes; only the manual publish endpoint does.
- Expired contracts and campaigns are never delivered.
- Renewal is idempotent under repeated/simultaneous scheduled runs.
- R2 upload rejects invalid MIME, excessive size, mismatched metadata and arbitrary object keys.
- Audit events are written for success, denial and failure paths without storing secrets.
