# Independent Cloudflare Pages deployment — SAHROUD Ad Manager

## Purpose

Publish the advertising dashboard as its own Cloudflare Pages project. Do not reuse the existing `sahroud-family-guard` Pages project or its preview URLs. Do not change the Family Guard Pages project.

## Existing application source

- Repository: `sahroud/danky`
- Branch: `feat/sahroud-ad-manager-ui`
- Dashboard HTML: `platform/admin/ads.html`
- Recommended Pages project name: `sahroud-ad-manager`
- Recommended production hostname after Cloudflare provisions it: `sahroud-ad-manager.pages.dev` (availability must be confirmed by Cloudflare; do not assume it is reserved).
- Framework preset: None
- Build command: leave empty (static HTML)
- Build output directory: `.`
- Root directory: `platform/admin`
- Production branch: `feat/sahroud-ad-manager-ui` during private testing; change to the protected release branch only after approval.
- Preview deployments: enabled for the feature branch.

Cloudflare may present slightly different labels. The important combination is repository `sahroud/danky`, branch `feat/sahroud-ad-manager-ui`, root directory `platform/admin`, no build command, output directory `.`.

## Critical CORS gate before browser login

The central Worker currently documents `CORS_ALLOWED_ORIGINS=https://sahroud.github.io`. The independent Pages hostname must be added to the Worker allowlist before browser requests from that hostname can succeed. Do not replace the existing origin; append the exact Cloudflare-provisioned origin, for example `https://sahroud-ad-manager.pages.dev`, only after the hostname is confirmed.

Do not use wildcard CORS for authenticated management endpoints. Do not add a guessed hostname. Preserve `https://sahroud.github.io` so existing SAHROUD apps continue working.

## Firebase gate

Add the exact Pages hostname to Firebase Authentication > Settings > Authorized domains. Use the actual hostname Cloudflare provisions. Do not place service-account credentials or private keys in the static site. The dashboard currently asks for the Firebase Web App public configuration on the device; these are public client values, not server secrets.

## Verification checklist

- [ ] Create a new Pages project named `sahroud-ad-manager`; verify it is not the existing `sahroud-family-guard` project.
- [ ] Connect repository `sahroud/danky` and branch `feat/sahroud-ad-manager-ui`.
- [ ] Set root directory `platform/admin`, no build command, output directory `.`.
- [ ] Confirm Cloudflare generated the independent Pages URL.
- [ ] Add that exact origin to Worker `CORS_ALLOWED_ORIGINS`, retaining existing origins.
- [ ] Add that exact hostname to Firebase Authorized domains.
- [ ] Test static page load, Firebase Google sign-in, `/v1/auth/session`, account list and account-scoped dashboard reads.
- [ ] Verify a non-admin account is not offered access and API rejects non-owner/admin roles.
- [ ] Keep PR #6 as draft; do not merge or deploy production Worker/D1 as part of this Pages setup.
- [ ] Do not claim customer image upload, campaign approval/publishing, automatic renewal job, or public ad delivery is live; those remain unimplemented.

## Current limitation

Cloudflare Pages project creation and Worker environment-variable updates require an authorized Cloudflare dashboard session. No Cloudflare account-management connector is available in this workflow, so those account actions cannot be performed from GitHub. This runbook prepares the exact configuration without touching the Family Guard project or production Worker.
