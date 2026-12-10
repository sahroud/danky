import { importX509, jwtVerify } from "jose";

const API_VERSION = "0.3.0";
const FIREBASE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const ALLOWED_FIREBASE_PROVIDERS = new Set(["google.com", "phone"]);
let firebaseCertCache = { keys: null, expiresAt: 0 };

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
      ...headers
    }
  });

function allowedOrigins(env) {
  return String(env?.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization, X-SAHROUD-ACCOUNT",
    "access-control-max-age": "600",
    "vary": "Origin"
  };
}

function withHeaders(response, extra = {}) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function databaseHealth(env) {
  if (!env?.CORE_DB) return "not_configured";
  try {
    const result = await env.CORE_DB.prepare("SELECT 1 AS ok").first();
    return result?.ok === 1 ? "ok" : "error";
  } catch {
    return "error";
  }
}

async function listProducts(env) {
  if (!env?.CORE_DB) {
    return json({ error: "core_database_not_configured" }, 503);
  }

  try {
    const result = await env.CORE_DB.prepare(
      "SELECT product_key, display_name, category, lifecycle_status FROM products WHERE lifecycle_status <> 'retired' ORDER BY display_name"
    ).all();

    const products = (result?.results || []).map(row => ({
      id: row.product_key,
      name: row.display_name,
      category: row.category,
      status: row.lifecycle_status
    }));

    return json({ products, count: products.length, api_version: API_VERSION });
  } catch {
    return json({ error: "catalog_unavailable" }, 503);
  }
}

async function getProduct(env, productKey) {
  if (!/^[a-z0-9-]{2,64}$/.test(productKey)) {
    return json({ error: "invalid_product_key" }, 400);
  }
  if (!env?.CORE_DB) {
    return json({ error: "core_database_not_configured" }, 503);
  }

  try {
    const row = await env.CORE_DB.prepare(
      "SELECT product_key, display_name, category, lifecycle_status FROM products WHERE product_key = ? AND lifecycle_status <> 'retired'"
    ).bind(productKey).first();

    if (!row) return json({ error: "product_not_found" }, 404);
    return json({
      product: {
        id: row.product_key,
        name: row.display_name,
        category: row.category,
        status: row.lifecycle_status
      },
      api_version: API_VERSION
    });
  } catch {
    return json({ error: "catalog_unavailable" }, 503);
  }
}

function bearerToken(request) {
  const header = request.headers.get("Authorization") || "";
  const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(header);
  if (!match || match[1].length > 8192) return null;
  return match[1];
}

async function firebaseCertificates() {
  if (firebaseCertCache.keys && firebaseCertCache.expiresAt > Date.now()) {
    return firebaseCertCache.keys;
  }

  const response = await fetch(FIREBASE_CERTS_URL, {
    headers: { Accept: "application/json" },
    cf: { cacheTtl: 300, cacheEverything: true }
  });
  if (!response.ok) throw new Error("firebase_certificates_unavailable");

  const keys = await response.json();
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) {
    throw new Error("firebase_certificates_invalid");
  }

  const cacheControl = response.headers.get("cache-control") || "";
  const maxAge = Number(/max-age=(\d+)/i.exec(cacheControl)?.[1] || 300);
  firebaseCertCache = {
    keys,
    expiresAt: Date.now() + Math.max(60, Math.min(maxAge, 3600)) * 1000
  };
  return keys;
}

async function verifyFirebaseIdToken(token, env) {
  const projectId = String(env?.FIREBASE_PROJECT_ID || "").trim();
  if (!projectId) throw Object.assign(new Error("auth_not_configured"), { status: 503 });
  if (!token) throw Object.assign(new Error("authentication_required"), { status: 401 });

  let protectedHeader;
  try {
    const firstPart = token.split(".")[0];
    protectedHeader = JSON.parse(atob(firstPart.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    throw Object.assign(new Error("invalid_identity_token"), { status: 401 });
  }
  if (protectedHeader?.alg !== "RS256" || typeof protectedHeader.kid !== "string") {
    throw Object.assign(new Error("invalid_identity_token"), { status: 401 });
  }

  let certs;
  try {
    certs = await firebaseCertificates();
  } catch {
    throw Object.assign(new Error("identity_provider_unavailable"), { status: 503 });
  }
  const certificate = certs[protectedHeader.kid];
  if (typeof certificate !== "string") {
    firebaseCertCache.expiresAt = 0;
    throw Object.assign(new Error("identity_key_not_found"), { status: 401 });
  }

  let payload;
  try {
    const publicKey = await importX509(certificate, "RS256");
    const verified = await jwtVerify(token, publicKey, {
      algorithms: ["RS256"],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
      clockTolerance: 5
    });
    payload = verified.payload;
  } catch {
    throw Object.assign(new Error("invalid_identity_token"), { status: 401 });
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    typeof payload.sub !== "string" ||
    !payload.sub ||
    payload.sub.length > 128 ||
    typeof payload.iat !== "number" ||
    payload.iat > now + 60 ||
    typeof payload.auth_time !== "number" ||
    payload.auth_time > now + 60 ||
    typeof payload.exp !== "number" ||
    payload.exp <= now
  ) {
    throw Object.assign(new Error("invalid_identity_claims"), { status: 401 });
  }

  const signInProvider = payload.firebase?.sign_in_provider;
  if (!ALLOWED_FIREBASE_PROVIDERS.has(signInProvider)) {
    throw Object.assign(new Error("sign_in_provider_not_allowed"), { status: 403 });
  }
  if (signInProvider === "google.com" && payload.email_verified !== true) {
    throw Object.assign(new Error("verified_google_email_required"), { status: 403 });
  }
  if (signInProvider === "phone" && (
    typeof payload.phone_number !== "string" ||
    !/^\+[1-9]\d{7,14}$/.test(payload.phone_number)
  )) {
    throw Object.assign(new Error("verified_phone_number_required"), { status: 403 });
  }

  return {
    subject: payload.sub,
    provider: signInProvider,
    emailVerified: payload.email_verified === true
  };
}

async function resolveCentralIdentity(env, identity) {
  if (!env?.CORE_DB) throw Object.assign(new Error("core_database_not_configured"), { status: 503 });

  // First distinguish an existing but disabled principal from a genuinely new identity.
  // Never silently provision a replacement principal for a suspended/closed identity.
  const linked = await env.CORE_DB.prepare(
    "SELECT ai.principal_id, p.status AS principal_status FROM account_identities ai JOIN principals p ON p.id = ai.principal_id WHERE ai.provider = 'firebase' AND ai.provider_subject = ? LIMIT 1"
  ).bind(identity.subject).first();

  if (linked) {
    if (linked.principal_status !== "active") {
      throw Object.assign(new Error("principal_not_active"), { status: 403 });
    }

    const membership = await env.CORE_DB.prepare(
      "SELECT am.account_id FROM account_memberships am JOIN accounts a ON a.id = am.account_id WHERE am.principal_id = ? AND am.status = 'active' AND a.status = 'active' ORDER BY am.created_at, am.account_id LIMIT 1"
    ).bind(linked.principal_id).first();

    if (!membership) {
      throw Object.assign(new Error("active_account_membership_required"), { status: 403 });
    }
    return { principalId: linked.principal_id, accountId: membership.account_id };
  }

  const principalId = crypto.randomUUID();
  const accountId = crypto.randomUUID();
  const identityId = crypto.randomUUID();
  const now = new Date().toISOString();

  await env.CORE_DB.batch([
    env.CORE_DB.prepare(
      "INSERT OR IGNORE INTO principals (id, status, created_at, updated_at) SELECT ?, 'active', ?, ? WHERE NOT EXISTS (SELECT 1 FROM account_identities WHERE provider = 'firebase' AND provider_subject = ?)"
    ).bind(principalId, now, now, identity.subject),
    env.CORE_DB.prepare(
      "INSERT OR IGNORE INTO accounts (id, account_type, display_name, status, created_at, updated_at) SELECT ?, 'personal', 'SAHROUD User', 'active', ?, ? WHERE EXISTS (SELECT 1 FROM principals WHERE id = ?)"
    ).bind(accountId, now, now, principalId),
    env.CORE_DB.prepare(
      "INSERT OR IGNORE INTO account_memberships (account_id, principal_id, role, status, created_at, updated_at) SELECT ?, ?, 'owner', 'active', ?, ? WHERE EXISTS (SELECT 1 FROM principals WHERE id = ?)"
    ).bind(accountId, principalId, now, now, principalId),
    env.CORE_DB.prepare(
      "INSERT OR IGNORE INTO account_identities (id, principal_id, provider, provider_subject, verified_at, created_at) SELECT ?, ?, 'firebase', ?, ?, ? WHERE EXISTS (SELECT 1 FROM principals WHERE id = ?)"
    ).bind(identityId, principalId, identity.subject, now, now, principalId)
  ]);

  const resolved = await env.CORE_DB.prepare(
    "SELECT ai.principal_id, am.account_id FROM account_identities ai JOIN principals p ON p.id = ai.principal_id AND p.status = 'active' JOIN account_memberships am ON am.principal_id = ai.principal_id AND am.status = 'active' JOIN accounts a ON a.id = am.account_id AND a.status = 'active' WHERE ai.provider = 'firebase' AND ai.provider_subject = ? ORDER BY am.created_at, am.account_id LIMIT 1"
  ).bind(identity.subject).first();

  if (!resolved) throw Object.assign(new Error("account_provisioning_failed"), { status: 503 });
  return { principalId: resolved.principal_id, accountId: resolved.account_id };
}

async function authenticate(request, env) {
  const token = bearerToken(request);
  const identity = await verifyFirebaseIdToken(token, env);
  const central = await resolveCentralIdentity(env, identity);
  return json({
    authenticated: true,
    principal_id: central.principalId,
    account_id: central.accountId,
    sign_in_provider: identity.provider,
    api_version: API_VERSION
  });
}


async function listMyAccounts(request, env) {
  const token = bearerToken(request);
  const identity = await verifyFirebaseIdToken(token, env);
  const central = await resolveCentralIdentity(env, identity);
  const result = await env.CORE_DB.prepare(
    "SELECT a.id AS account_id, a.account_type, a.display_name, am.role, am.created_at FROM account_memberships am JOIN accounts a ON a.id = am.account_id WHERE am.principal_id = ? AND am.status = 'active' AND a.status = 'active' ORDER BY am.created_at, am.account_id"
  ).bind(central.principalId).all();

  const accounts = (result?.results || []).map(row => ({
    id: row.account_id,
    type: row.account_type,
    name: row.display_name,
    role: row.role
  }));
  return json({ accounts, count: accounts.length, api_version: API_VERSION });
}

async function currentUser(request, env) {
  const token = bearerToken(request);
  const identity = await verifyFirebaseIdToken(token, env);
  const central = await resolveCentralIdentity(env, identity);
  if (!env?.CORE_DB) return json({ error: "core_database_not_configured" }, 503);

  const row = await env.CORE_DB.prepare(
    "SELECT p.id AS principal_id, p.status AS principal_status, a.id AS account_id, a.display_name AS account_name, am.role AS account_role FROM principals p JOIN account_memberships am ON am.principal_id = p.id AND am.account_id = ? AND am.status = 'active' JOIN accounts a ON a.id = am.account_id AND a.status = 'active' WHERE p.id = ? AND p.status = 'active' LIMIT 1"
  ).bind(central.accountId, central.principalId).first();

  if (!row) throw Object.assign(new Error("active_account_membership_required"), { status: 403 });
  return json({
    user: {
      principal_id: row.principal_id,
      status: row.principal_status,
      account_id: row.account_id,
      account_name: row.account_name,
      account_role: row.account_role,
      sign_in_provider: identity.provider
    },
    api_version: API_VERSION
  });
}


async function resolveAdsManagerAccount(env, identity, accountId) {
  if (!env?.CORE_DB) throw Object.assign(new Error("core_database_not_configured"), { status: 503 });
  if (typeof accountId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(accountId)) {
    throw Object.assign(new Error("account_context_required"), { status: 400 });
  }
  const row = await env.CORE_DB.prepare("SELECT p.id AS principal_id, am.account_id, am.role FROM account_identities ai JOIN principals p ON p.id = ai.principal_id JOIN account_memberships am ON am.principal_id = p.id JOIN accounts a ON a.id = am.account_id WHERE ai.provider = 'firebase' AND ai.provider_subject = ? AND p.status = 'active' AND am.account_id = ? AND am.status = 'active' AND a.status = 'active' LIMIT 1").bind(identity.subject, accountId).first();
  if (row && ["owner", "admin"].includes(row.role)) {
    return { principalId: row.principal_id, accountId: row.account_id, role: row.role };
  }

  // A platform-wide grant is independent of account ownership. It authorizes
  // advertising operations only, and only against an explicitly selected,
  // currently active account.
  const platformAdmin = await env.CORE_DB.prepare("SELECT p.id AS principal_id, a.id AS account_id FROM account_identities ai JOIN principals p ON p.id = ai.principal_id JOIN ad_platform_admins pa ON pa.principal_id = p.id AND pa.status = 'active' JOIN accounts a ON a.id = ? AND a.status = 'active' WHERE ai.provider = 'firebase' AND ai.provider_subject = ? AND p.status = 'active' LIMIT 1").bind(accountId, identity.subject).first();
  if (platformAdmin) {
    return { principalId: platformAdmin.principal_id, accountId: platformAdmin.account_id, role: "platform_admin" };
  }
  if (!row) throw Object.assign(new Error("account_access_denied"), { status: 403 });
  throw Object.assign(new Error("ads_manager_role_required"), { status: 403 });
}

async function requireAdsManager(request, env) {
  const identity = await verifyFirebaseIdToken(bearerToken(request), env);
  return resolveAdsManagerAccount(env, identity, request.headers.get("X-SAHROUD-ACCOUNT"));
}
async function listAdsPlatformAccounts(request, env) {
  const identity = await verifyFirebaseIdToken(bearerToken(request), env);
  if (!env?.CORE_DB) throw Object.assign(new Error("core_database_not_configured"), { status: 503 });
  const operator = await env.CORE_DB.prepare(
    "SELECT p.id AS principal_id FROM account_identities ai JOIN principals p ON p.id = ai.principal_id JOIN ad_platform_admins pa ON pa.principal_id = p.id AND pa.status = 'active' WHERE ai.provider = 'firebase' AND ai.provider_subject = ? AND p.status = 'active' LIMIT 1"
  ).bind(identity.subject).first();
  if (!operator) throw Object.assign(new Error("ads_platform_admin_required"), { status: 403 });
  const result = await env.CORE_DB.prepare(
    "SELECT a.id AS account_id, a.account_type, a.display_name, a.status, a.created_at, (SELECT COUNT(*) FROM ad_customers cu WHERE cu.account_id = a.id) AS customers, (SELECT COUNT(*) FROM ad_contracts c JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = a.id AND c.status = 'active') AS active_contracts, (SELECT COUNT(*) FROM ad_campaigns ca JOIN ad_contracts c ON c.id = ca.contract_id JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = a.id AND ca.status = 'pending_review') AS pending_review, (SELECT COUNT(*) FROM ad_campaigns ca JOIN ad_contracts c ON c.id = ca.contract_id JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = a.id AND ca.status = 'published') AS published_campaigns FROM accounts a WHERE a.status = 'active' ORDER BY a.created_at DESC, a.id LIMIT 200"
  ).all();
  const accounts = (result?.results || []).map(row => ({
    id: row.account_id, type: row.account_type, name: row.display_name,
    status: row.status, customers: Number(row.customers || 0),
    active_contracts: Number(row.active_contracts || 0),
    pending_review: Number(row.pending_review || 0),
    published_campaigns: Number(row.published_campaigns || 0)
  }));
  return json({ accounts, count: accounts.length, limit: 200, api_version: API_VERSION });
}

async function readAdsOverview(env, accountId) {
  const row = await env.CORE_DB.prepare("SELECT (SELECT COUNT(*) FROM ad_customers WHERE account_id = ?) AS customers, (SELECT COUNT(*) FROM ad_contracts c JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = ? AND c.status = 'active') AS active_contracts, (SELECT COUNT(*) FROM ad_campaigns ca JOIN ad_contracts c ON c.id = ca.contract_id JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = ? AND ca.status = 'pending_review') AS pending_review, (SELECT COUNT(*) FROM ad_campaigns ca JOIN ad_contracts c ON c.id = ca.contract_id JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = ? AND ca.status = 'published') AS published_campaigns").bind(accountId, accountId, accountId, accountId).first();
  return row || {};
}
async function readAdsCustomers(env, accountId) {
  const result = await env.CORE_DB.prepare("SELECT id, display_name, contact_name, email, phone, status, created_at, updated_at FROM ad_customers WHERE account_id = ? ORDER BY created_at DESC LIMIT 200").bind(accountId).all();
  return result?.results || [];
}
async function readAdsContracts(env, accountId) {
  const result = await env.CORE_DB.prepare("SELECT c.id, c.customer_id, cu.display_name AS customer_name, c.contract_code, c.starts_at, c.ends_at, c.price_minor, c.currency, c.renewal_mode, c.renewal_period_days, c.auto_renew_enabled, c.next_renewal_at, c.status, c.notes FROM ad_contracts c JOIN ad_customers cu ON cu.id = c.customer_id WHERE cu.account_id = ? ORDER BY c.ends_at DESC LIMIT 200").bind(accountId).all();
  return result?.results || [];
}
async function readAdsCampaigns(env, accountId) {
  const result = await env.CORE_DB.prepare("SELECT ca.id, ca.contract_id, ca.creative_id, ca.name, ca.scope, ca.starts_at, ca.ends_at, ca.status, ca.approved_at, ca.published_at, ca.review_reason, cu.display_name AS customer_name, c.contract_code, cr.title AS creative_title, cr.status AS creative_status FROM ad_campaigns ca JOIN ad_contracts c ON c.id = ca.contract_id JOIN ad_customers cu ON cu.id = c.customer_id JOIN ad_creatives cr ON cr.id = ca.creative_id WHERE cu.account_id = ? ORDER BY ca.created_at DESC LIMIT 200").bind(accountId).all();
  return result?.results || [];
}
async function adsOverview(request, env) {
  const actor = await requireAdsManager(request, env);
  return json({ overview: await readAdsOverview(env, actor.accountId), account_id: actor.accountId, api_version: API_VERSION });
}
async function adsCustomers(request, env) {
  const actor = await requireAdsManager(request, env);
  const customers = await readAdsCustomers(env, actor.accountId);
  return json({ customers, count: customers.length, account_id: actor.accountId });
}
async function adsContracts(request, env) {
  const actor = await requireAdsManager(request, env);
  const contracts = await readAdsContracts(env, actor.accountId);
  return json({ contracts, count: contracts.length, account_id: actor.accountId });
}
async function adsCampaigns(request, env) {
  const actor = await requireAdsManager(request, env);
  const campaigns = await readAdsCampaigns(env, actor.accountId);
  return json({ campaigns, count: campaigns.length, account_id: actor.accountId });
}

function validateCampaignReviewInput(body) {
  const action = cleanText(body.action, 16, "action", true);
  if (!["approve", "reject"].includes(action)) {
    throw Object.assign(new Error("invalid_review_action"), { status: 400 });
  }
  const reason = cleanText(body.reason, 1000, "reason", action === "reject");
  return { action, reason };
}

async function persistCampaignSubmitForReview(env, actor, campaignId) {
  const now = new Date().toISOString();
  const eventId = crypto.randomUUID();
  const results = await env.CORE_DB.batch([
    env.CORE_DB.prepare("UPDATE ad_campaigns SET status = 'pending_review', review_reason = NULL, updated_at = ? WHERE id = ? AND status = 'draft' AND EXISTS (SELECT 1 FROM ad_contracts c JOIN ad_customers cu ON cu.id = c.customer_id WHERE c.id = ad_campaigns.contract_id AND cu.account_id = ?)")
      .bind(now, campaignId, actor.accountId),
    env.CORE_DB.prepare("INSERT INTO ad_audit_events (id, actor_principal_id, campaign_id, event_type, outcome, metadata_json, created_at) SELECT ?, ?, ?, 'campaign.submitted_for_review', 'success', ?, ? WHERE changes() = 1")
      .bind(eventId, actor.principalId, campaignId, JSON.stringify({ account_id: actor.accountId }), now)
  ]);
  if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
    throw Object.assign(new Error("campaign_not_found_or_not_draft"), { status: 409 });
  }
  return { campaign_id: campaignId, status: "pending_review", submitted_at: now };
}

async function persistCampaignReview(env, actor, campaignId, input) {
  const now = new Date().toISOString();
  const eventId = crypto.randomUUID();
  const isApproval = input.action === "approve";
  const updateSql = isApproval
    ? "UPDATE ad_campaigns SET status = 'approved', approved_by = ?, approved_at = ?, review_reason = NULL, updated_at = ? WHERE id = ? AND status = 'pending_review' AND EXISTS (SELECT 1 FROM ad_contracts c JOIN ad_customers cu ON cu.id = c.customer_id WHERE c.id = ad_campaigns.contract_id AND cu.account_id = ?)"
    : "UPDATE ad_campaigns SET status = 'rejected', review_reason = ?, updated_at = ? WHERE id = ? AND status = 'pending_review' AND EXISTS (SELECT 1 FROM ad_contracts c JOIN ad_customers cu ON cu.id = c.customer_id WHERE c.id = ad_campaigns.contract_id AND cu.account_id = ?)";
  const updateValues = isApproval
    ? [actor.principalId, now, now, campaignId, actor.accountId]
    : [input.reason, now, campaignId, actor.accountId];
  const eventType = isApproval ? "campaign.approved" : "campaign.rejected";
  const metadata = { account_id: actor.accountId, reason: isApproval ? null : input.reason };
  const results = await env.CORE_DB.batch([
    env.CORE_DB.prepare(updateSql).bind(...updateValues),
    env.CORE_DB.prepare("INSERT INTO ad_audit_events (id, actor_principal_id, campaign_id, event_type, outcome, metadata_json, created_at) SELECT ?, ?, ?, ?, 'success', ?, ? WHERE changes() = 1")
      .bind(eventId, actor.principalId, campaignId, eventType, JSON.stringify(metadata), now)
  ]);
  if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
    throw Object.assign(new Error("campaign_not_found_or_not_pending_review"), { status: 409 });
  }
  return {
    campaign_id: campaignId,
    status: isApproval ? "approved" : "rejected",
    review_reason: isApproval ? null : input.reason,
    reviewed_at: now
  };
}

async function submitCampaignForReview(request, env, campaignId) {
  const actor = await requireAdsManager(request, env);
  const result = await persistCampaignSubmitForReview(env, actor, campaignId);
  return json({ ...result, account_id: actor.accountId });
}

async function reviewCampaign(request, env, campaignId) {
  const actor = await requireAdsManager(request, env);
  const input = validateCampaignReviewInput(await readAdsJson(request));
  const result = await persistCampaignReview(env, actor, campaignId, input);
  return json({ ...result, account_id: actor.accountId });
}


const MAX_ADS_BODY_BYTES = 16 * 1024;

async function readAdsJson(request) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_ADS_BODY_BYTES) throw Object.assign(new Error("request_body_too_large"), { status: 413 });
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_ADS_BODY_BYTES) {
    throw Object.assign(new Error("request_body_too_large"), { status: 413 });
  }
  let value;
  try { value = JSON.parse(raw); } catch {
    throw Object.assign(new Error("invalid_json"), { status: 400 });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Object.assign(new Error("invalid_request_body"), { status: 400 });
  }
  return value;
}

function cleanText(value, max, field, required = false) {
  if (value === undefined || value === null) {
    if (required) throw Object.assign(new Error("invalid_" + field), { status: 400 });
    return null;
  }
  if (typeof value !== "string") throw Object.assign(new Error("invalid_" + field), { status: 400 });
  const result = value.trim();
  if ((required && !result) || result.length > max) {
    throw Object.assign(new Error("invalid_" + field), { status: 400 });
  }
  return result || null;
}

function validateCustomerInput(body) {
  const display_name = cleanText(body.display_name, 120, "display_name", true);
  const contact_name = cleanText(body.contact_name, 120, "contact_name");
  const email = cleanText(body.email, 254, "email");
  const phone = cleanText(body.phone, 32, "phone");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw Object.assign(new Error("invalid_email"), { status: 400 });
  }
  if (phone && !/^[+0-9۰-۹٠-٩() .-]{5,32}$/.test(phone)) {
    throw Object.assign(new Error("invalid_phone"), { status: 400 });
  }
  return { display_name, contact_name, email, phone };
}

function normalizeContractDate(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw Object.assign(new Error("invalid_" + field), { status: 400 });
  }
  const date = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw Object.assign(new Error("invalid_" + field), { status: 400 });
  }
  return date.toISOString();
}

function validateContractInput(body) {
  const customer_id = cleanText(body.customer_id, 36, "customer_id", true);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(customer_id)) {
    throw Object.assign(new Error("invalid_customer_id"), { status: 400 });
  }
  const contract_code = cleanText(body.contract_code, 40, "contract_code", true);
  if (!/^[\p{L}\p{N}._/-]{2,40}$/u.test(contract_code)) {
    throw Object.assign(new Error("invalid_contract_code"), { status: 400 });
  }
  const starts_at = normalizeContractDate(body.starts_at, "starts_at");
  const ends_at = normalizeContractDate(body.ends_at, "ends_at");
  if (Date.parse(ends_at) <= Date.parse(starts_at)) {
    throw Object.assign(new Error("contract_end_must_follow_start"), { status: 400 });
  }
  const price_minor = body.price_minor === undefined ? 0 : body.price_minor;
  if (!Number.isSafeInteger(price_minor) || price_minor < 0 || price_minor > 9000000000000) {
    throw Object.assign(new Error("invalid_price_minor"), { status: 400 });
  }
  const renewal_period_days = body.renewal_period_days === undefined ? 30 : body.renewal_period_days;
  if (!Number.isInteger(renewal_period_days) || renewal_period_days < 1 || renewal_period_days > 3660) {
    throw Object.assign(new Error("invalid_renewal_period_days"), { status: 400 });
  }
  const auto_renew_enabled = body.auto_renew_enabled === undefined ? true : body.auto_renew_enabled;
  if (typeof auto_renew_enabled !== "boolean") {
    throw Object.assign(new Error("invalid_auto_renew_enabled"), { status: 400 });
  }
  const notes = cleanText(body.notes, 2000, "notes");
  return {
    customer_id, contract_code, starts_at, ends_at, price_minor,
    currency: "IRR",
    renewal_mode: auto_renew_enabled ? "automatic" : "manual",
    renewal_period_days,
    auto_renew_enabled: auto_renew_enabled ? 1 : 0,
    notes
  };
}

async function persistAdsCustomer(env, actor, input) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.CORE_DB.batch([
    env.CORE_DB.prepare("INSERT INTO ad_customers (id, account_id, display_name, contact_name, email, phone, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)")
      .bind(id, actor.accountId, input.display_name, input.contact_name, input.email, input.phone, now, now),
    env.CORE_DB.prepare("INSERT INTO ad_audit_events (id, actor_principal_id, customer_id, event_type, outcome, metadata_json, created_at) VALUES (?, ?, ?, 'customer.created', 'success', ?, ?)")
      .bind(crypto.randomUUID(), actor.principalId, id, JSON.stringify({ account_id: actor.accountId }), now)
  ]);
  return { customer: { id, ...input, status: "active", created_at: now, updated_at: now }, account_id: actor.accountId };
}

async function persistAdsContract(env, actor, input) {
  const customer = await env.CORE_DB.prepare(
    "SELECT id FROM ad_customers WHERE id = ? AND account_id = ? AND status = 'active' LIMIT 1"
  ).bind(input.customer_id, actor.accountId).first();
  if (!customer) throw Object.assign(new Error("customer_not_found_in_account"), { status: 404 });

  const duplicate = await env.CORE_DB.prepare(
    "SELECT id FROM ad_contracts WHERE contract_code = ? LIMIT 1"
  ).bind(input.contract_code).first();
  if (duplicate) throw Object.assign(new Error("contract_code_already_exists"), { status: 409 });

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.CORE_DB.batch([
      env.CORE_DB.prepare("INSERT INTO ad_contracts (id, customer_id, contract_code, starts_at, ends_at, price_minor, currency, renewal_mode, renewal_period_days, status, auto_renew_enabled, next_renewal_at, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, NULL, ?, ?, ?)")
        .bind(id, input.customer_id, input.contract_code, input.starts_at, input.ends_at, input.price_minor, input.currency, input.renewal_mode, input.renewal_period_days, input.auto_renew_enabled, input.notes, now, now),
      env.CORE_DB.prepare("INSERT INTO ad_audit_events (id, actor_principal_id, customer_id, contract_id, event_type, outcome, metadata_json, created_at) VALUES (?, ?, ?, ?, 'contract.created', 'success', ?, ?)")
        .bind(crypto.randomUUID(), actor.principalId, input.customer_id, id, JSON.stringify({ account_id: actor.accountId, initial_status: "draft" }), now)
    ]);
  } catch (error) {
    if (/UNIQUE constraint failed: ad_contracts\.contract_code/i.test(String(error?.message || error))) {
      throw Object.assign(new Error("contract_code_already_exists"), { status: 409 });
    }
    throw error;
  }
  return { contract: { id, ...input, status: "draft", next_renewal_at: null, created_at: now, updated_at: now }, account_id: actor.accountId };
}

async function createAdsCustomer(request, env) {
  const actor = await requireAdsManager(request, env);
  const input = validateCustomerInput(await readAdsJson(request));
  const result = await persistAdsCustomer(env, actor, input);
  return json(result, 201);
}

async function createAdsContract(request, env) {
  const actor = await requireAdsManager(request, env);
  const input = validateContractInput(await readAdsJson(request));
  const result = await persistAdsContract(env, actor, input);
  return json(result, 201);
}

async function handle(request, env = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const origins = allowedOrigins(env);

  if (origin && !origins.includes(origin)) {
    return json({ error: "origin_not_allowed" }, 403, { vary: "Origin" });
  }

  if (request.method === "OPTIONS") {
    if (!origin) return json({ error: "cors_origin_required" }, 400);
    return new Response(null, {
      status: 204,
      headers: corsHeaders(request, env)
    });
  }

  let response;
  if (request.method === "GET" && url.pathname === "/health") {
    const coreDb = await databaseHealth(env);
    response = json({
      service: "SAHROUD CENTRAL API",
      status: coreDb === "ok" ? "ok" : "degraded",
      version: API_VERSION,
      dependencies: { core_db: coreDb }
    });
  } else if (request.method === "GET" && url.pathname === "/v1/version") {
    response = json({ api_version: API_VERSION, service: "sahroud-central-api" });
  } else if (request.method === "GET" && url.pathname === "/v1/catalog/products") {
    response = await listProducts(env);
  } else if (request.method === "GET" && url.pathname.startsWith("/v1/catalog/products/")) {
    const productKey = url.pathname.slice("/v1/catalog/products/".length);
    response = await getProduct(env, productKey);
  } else if (request.method === "POST" && url.pathname === "/v1/auth/session") {
    response = await authenticate(request, env);
  } else if (request.method === "GET" && url.pathname === "/v1/me/accounts") {
    response = await listMyAccounts(request, env);
  } else if (request.method === "GET" && url.pathname === "/v1/me") {
    response = await currentUser(request, env);
  } else if (request.method === "GET" && url.pathname === "/v1/ads/platform/accounts") {\n    response = await listAdsPlatformAccounts(request, env);\n  } else if (request.method === "GET" && url.pathname === "/v1/ads/overview") {
    response = await adsOverview(request, env);
  } else if (request.method === "GET" && url.pathname === "/v1/ads/customers") {
    response = await adsCustomers(request, env);
  } else if (request.method === "GET" && url.pathname === "/v1/ads/contracts") {
    response = await adsContracts(request, env);
  } else if (request.method === "GET" && url.pathname === "/v1/ads/campaigns") {
    response = await adsCampaigns(request, env);
  } else if (request.method === "POST" && /^\/v1\/ads\/campaigns\/[0-9a-f-]{36}\/submit-review$/i.test(url.pathname)) {
    const campaignId = url.pathname.split("/")[4];
    response = await submitCampaignForReview(request, env, campaignId);
  } else if (request.method === "POST" && /^\/v1\/ads\/campaigns\/[0-9a-f-]{36}\/review$/i.test(url.pathname)) {
    const campaignId = url.pathname.split("/")[4];
    response = await reviewCampaign(request, env, campaignId);
  } else if (request.method === "POST" && url.pathname === "/v1/ads/customers") {
    response = await createAdsCustomer(request, env);
  } else if (request.method === "POST" && url.pathname === "/v1/ads/contracts") {
    response = await createAdsContract(request, env);
  } else if (["/v1/ads/customers", "/v1/ads/contracts", "/v1/ads/campaigns"].includes(url.pathname)) {
    response = json({ error: "method_not_allowed" }, 405, { allow: "GET, POST, OPTIONS" });
  } else if (url.pathname === "/v1/auth/session") {
    response = json({ error: "method_not_allowed" }, 405, { allow: "POST, OPTIONS" });
  } else if (url.pathname === "/v1/me") {
    response = json({ error: "method_not_allowed" }, 405, { allow: "GET, OPTIONS" });
  } else if (request.method !== "GET") {
    response = json({ error: "method_not_allowed" }, 405, { allow: "GET, OPTIONS" });
  } else {
    response = json({ error: "not_found" }, 404);
  }

  return withHeaders(response, corsHeaders(request, env));
}

export default {
  fetch(request, env) {
    return handle(request, env).catch(error => {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      const code = status < 500 && typeof error?.message === "string"
        ? error.message
        : status === 503 && error?.message === "auth_not_configured"
          ? "auth_not_configured"
          : "internal_server_error";
      // Preserve the exact allowed-origin CORS headers on auth and unexpected errors.
      // Otherwise browsers hide the API's real 401/403/503 response as "Failed to fetch".
      return withHeaders(json({ error: code }, status), corsHeaders(request, env));
    });
  }
};

export { handle, API_VERSION, databaseHealth, verifyFirebaseIdToken, resolveCentralIdentity, listMyAccounts, listAdsPlatformAccounts, requireAdsManager, adsOverview, adsCustomers, adsContracts, readAdsOverview, readAdsCustomers, readAdsContracts, readAdsCampaigns, resolveAdsManagerAccount, readAdsJson, validateCustomerInput, validateContractInput, normalizeContractDate, persistAdsCustomer, persistAdsContract, validateCampaignReviewInput, persistCampaignSubmitForReview, persistCampaignReview };
