# SAHROUD API / Cloudflare / Firebase Audit

Date: 2026-12-04
Scope: read-only review of the current `main` branch and previously verified public health endpoints.
Branch: `fix/api-cloudflare-firebase-audit`

## Safety boundary

- No production Worker deployment was performed.
- No production D1 database or migration was changed.
- No Firebase credentials, private keys, or Worker secrets were read or committed.
- The central platform implementation reviewed in the separate feature branch is not present in the current `main` branch. Do not copy or merge it wholesale as part of this Family Guard patch.

## Confirmed findings in Family Guard source

### P1 — Invite-code guessing protection

Both `POST /v1/parents/invite` and `POST /v1/invites` create an 8-hex-character code using `randomToken(4)`. The inspected Worker source does not implement attempt throttling for `POST /v1/parents/accept` or `POST /v1/devices/pair`.

Required remediation:
- Add durable rate limiting / failed-attempt counters keyed by a privacy-preserving combination of source and invite flow.
- Add progressive delay or temporary lockout and bounded retention.
- Keep one-time use and expiry checks atomic.
- Add tests for repeated invalid attempts, lockout expiry, and legitimate invite acceptance.

Do not rely on in-memory Worker state for a distributed rate limit.

### P1 — Location timestamp trust

`POST /v1/location` accepts a client-provided `recorded_at` and the latest-location queries sort by that client-controlled value. A device clock set far into the future can make stale coordinates appear newest.

Required remediation:
- Persist server-generated `received_at` as the authoritative arrival time.
- Validate client `recorded_at` against a documented, bounded clock-skew policy.
- Sort latest-location queries by server receipt time, with a deterministic tie-breaker.
- Preserve client time as metadata rather than treating it as authoritative.
- Add tests for future, stale, malformed and missing client timestamps.

### P1 — CORS headers on unexpected errors

The normal response path applies `corsHeaders`, but the outer `catch` returns `json({ error: "internal_error" }, 500)` directly. That error response omits the allowed-origin CORS headers and may surface to browser clients as an opaque `Failed to fetch`.

Required remediation:
- Apply the same allowlisted CORS policy to success and error responses, including the outer exception handler.
- Never reflect an arbitrary Origin.
- Add tests for allowed origin, disallowed origin, OPTIONS, route errors and thrown exceptions.

### P1 — Cloudflare deployment placeholders

`family-guard/server/wrangler.toml` on `main` still contains placeholder D1 database ID and dashboard origin values.

Required remediation:
- Keep placeholders out of production deployment.
- Use a checked-in non-secret example plus documented environment-specific configuration, or populate the real non-secret deployment identifiers only after verifying them in the Cloudflare account.
- Keep secrets in Worker Secrets, never in `vars` or source control.
- Do not guess a D1 ID or deploy this file while placeholders remain.

## Central API / Firebase findings requiring the central implementation branch

The previously reviewed central API source was on `feat/sahroud-central-foundation`, not on `main`. The following issues must be fixed against that exact implementation after an explicit branch-integration plan; this patch must not silently import the 59-ahead / 83-behind feature branch history.

- Align active-account and membership checks between session creation and `/v1/me`.
- Make account-context selection explicit when one Firebase UID has multiple active memberships.
- Define a revocation/session-invalidation policy; ordinary Firebase ID-token signature/claim verification alone does not establish that a token has not been revoked.
- Add end-to-end tests using valid signed Firebase ID tokens, relevant claims, key rotation and invalid/revoked sessions.
- Reconcile the stale deployment-status document with the live central Worker version previously observed as 0.3.0.

## Implemented in this draft PR

- Added D1-backed per-IP, per-route fixed-window limits: 5 requests per 10 minutes for invite creation and 10 per 10 minutes for invite acceptance / device pairing. Only a SHA-256 hash of the IP-and-route key is stored; expired buckets are purged during rate-limit checks.
- Latest-location selection now uses server receipt time with a stable row-ID tie-breaker; client timestamps more than five minutes in the future are rejected.
- Unexpected Worker exceptions now preserve the same allowlisted CORS headers as ordinary responses.
- Added migration `0003_rate_limits.sql` and updated the deployment instructions.

These changes are code-reviewed at diff level only; they have not been deployed or exercised against a non-production D1 database. IP-based throttling is a baseline defense, not a substitute for stronger abuse controls (e.g. account/device-level limits and edge protections).

## Validation and release gates

1. Add focused unit/integration tests for the Family Guard fixes.
2. Run the repository's actual test and lint commands after confirming its package scripts.
3. Review the complete diff and migration compatibility.
4. Open a draft PR for review.
5. Obtain separate explicit approval before any production D1 migration or Cloudflare deployment.

## Independent service boundary

The `sahroud/A/counter` analytics Worker remains a separate service. Do not merge its database, credentials, or deployment lifecycle into SAHROUD CENTRAL as part of this work.
