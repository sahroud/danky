import test from "node:test";
import assert from "node:assert/strict";
import worker, { API_VERSION, resolveCentralIdentity, validateCustomerInput, validateContractInput, normalizeContractDate, readAdsJson, resolveAdsManagerAccount, persistAdsCustomer, persistAdsContract, validateCampaignReviewInput, readAdsOverview, readAdsCustomers, readAdsContracts, readAdsCampaigns } from "../src/index.js";

const request = (path, options = {}) =>
  new Request("https://central.example" + path, options);

function mockDatabase(products = []) {
  return {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        async first() {
          if (sql.includes("SELECT 1 AS ok")) return { ok: 1 };
          if (sql.includes("FROM products")) {
            return products.find(row => row.product_key === values[0]) || null;
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM products")) return { results: products };
          return { results: [] };
        }
      };
    }
  };
}

const productRows = [
  { product_key: "family-guard", display_name: "SAHROUD FAMILY GUARD", category: "safety", lifecycle_status: "development" },
  { product_key: "steel", display_name: "SAHROUD STEEL", category: "engineering", lifecycle_status: "development" }
];


function identityDatabase({ principalStatus = "active", membership = { account_id: "account-active" } } = {}) {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      let values = [];
      statements.push(sql);
      return {
        bind(...args) { values = args; return this; },
        async first() {
          if (sql.includes("FROM account_identities ai JOIN principals p")) {
            return { principal_id: "principal-1", principal_status: principalStatus };
          }
          if (sql.includes("FROM account_memberships am JOIN accounts a")) {
            return membership;
          }
          return null;
        }
      };
    }
  };
}

test("central identity rejects a suspended principal instead of provisioning a replacement", async () => {
  const db = identityDatabase({ principalStatus: "suspended" });
  await assert.rejects(
    resolveCentralIdentity({ CORE_DB: db }, { subject: "firebase-user-1" }),
    error => error.status === 403 && error.message === "principal_not_active"
  );
  assert.equal(db.statements.length, 1);
});

test("central identity rejects principals without an active membership in an active account", async () => {
  const db = identityDatabase({ membership: null });
  await assert.rejects(
    resolveCentralIdentity({ CORE_DB: db }, { subject: "firebase-user-1" }),
    error => error.status === 403 && error.message === "active_account_membership_required"
  );
  assert.match(db.statements[1], /a\.status = 'active'/);
});

test("central identity resolves only an active account membership", async () => {
  const db = identityDatabase({ membership: { account_id: "account-active" } });
  const identity = await resolveCentralIdentity(
    { CORE_DB: db },
    { subject: "firebase-user-1" }
  );
  assert.deepEqual(identity, { principalId: "principal-1", accountId: "account-active" });
  assert.match(db.statements[1], /am\.status = 'active'/);
  assert.match(db.statements[1], /a\.status = 'active'/);
});

test("health reports a healthy core database", async () => {
  const response = await worker.fetch(request("/health"), { CORE_DB: mockDatabase() });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "ok");
  assert.equal(body.dependencies.core_db, "ok");
  assert.equal(body.version, API_VERSION);
});

test("health clearly reports a missing database binding", async () => {
  const response = await worker.fetch(request("/health"), {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, "degraded");
  assert.equal(body.dependencies.core_db, "not_configured");
});

test("version endpoint does not require database access", async () => {
  const response = await worker.fetch(request("/v1/version"), {});
  assert.equal(response.status, 200);
  assert.equal((await response.json()).api_version, API_VERSION);
});

test("catalog reads the central product registry from D1", async () => {
  const response = await worker.fetch(request("/v1/catalog/products"), {
    CORE_DB: mockDatabase(productRows)
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.count, 2);
  assert.equal(body.products[0].id, "family-guard");
  assert.equal(body.products[1].id, "steel");
  assert.equal(body.products[0].category, "safety");
});

test("catalog refuses to pretend it is live when D1 is not configured", async () => {
  const response = await worker.fetch(request("/v1/catalog/products"), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "core_database_not_configured");
});

test("product detail returns a registered product only", async () => {
  const response = await worker.fetch(request("/v1/catalog/products/steel"), {
    CORE_DB: mockDatabase(productRows)
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).product.id, "steel");
});

test("invalid product keys are rejected", async () => {
  const response = await worker.fetch(request("/v1/catalog/products/Bad%20Key"), {
    CORE_DB: mockDatabase(productRows)
  });
  assert.equal(response.status, 400);
});

test("unknown products return 404", async () => {
  const response = await worker.fetch(request("/v1/catalog/products/unknown"), {
    CORE_DB: mockDatabase(productRows)
  });
  assert.equal(response.status, 404);
});

test("unknown routes return 404", async () => {
  const response = await worker.fetch(request("/unknown"), {});
  assert.equal(response.status, 404);
});

test("write methods are disabled until authentication and authorization are designed", async () => {
  const response = await worker.fetch(request("/v1/catalog/products", { method: "POST" }), {});
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, OPTIONS");
});

test("unlisted browser origins are rejected", async () => {
  const response = await worker.fetch(request("/health", {
    headers: { Origin: "https://untrusted.example" }
  }), {
    CORE_DB: mockDatabase(),
    CORS_ALLOWED_ORIGINS: "https://app.sahroud.example"
  });
  assert.equal(response.status, 403);
});

test("listed browser origins receive exact CORS permission", async () => {
  const response = await worker.fetch(request("/health", {
    headers: { Origin: "https://app.sahroud.example" }
  }), {
    CORE_DB: mockDatabase(),
    CORS_ALLOWED_ORIGINS: "https://app.sahroud.example"
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.sahroud.example");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("CORS preflight accepts only an explicitly allowed origin", async () => {
  const response = await worker.fetch(request("/v1/catalog/products", {
    method: "OPTIONS",
    headers: {
      Origin: "https://app.sahroud.example",
      "Access-Control-Request-Method": "GET"
    }
  }), {
    CORS_ALLOWED_ORIGINS: "https://app.sahroud.example"
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.sahroud.example");
});

test("native requests without an Origin header remain supported", async () => {
  const response = await worker.fetch(request("/v1/version"), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("auth session is disabled until Firebase project is configured", async () => {
  const response = await worker.fetch(request("/v1/auth/session", { method: "POST" }), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "auth_not_configured");
});

test("auth session requires a bearer identity token", async () => {
  const response = await worker.fetch(request("/v1/auth/session", { method: "POST" }), {
    FIREBASE_PROJECT_ID: "sahroud-central-test"
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "authentication_required");
});

test("current user endpoint requires a bearer identity token", async () => {
  const response = await worker.fetch(request("/v1/me"), {
    FIREBASE_PROJECT_ID: "sahroud-central-test",
    CORE_DB: mockDatabase()
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "authentication_required");
});

test("CORS advertises POST for Firebase authentication", async () => {
  const response = await worker.fetch(request("/v1/auth/session", {
    method: "OPTIONS",
    headers: {
      Origin: "https://app.sahroud.example",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization"
    }
  }), { CORS_ALLOWED_ORIGINS: "https://app.sahroud.example" });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-methods"), "GET, POST, OPTIONS");
  assert.equal(response.headers.get("access-control-allow-headers"), "Content-Type, Authorization, X-SAHROUD-ACCOUNT");
});

test("authentication errors preserve CORS headers for an allowed browser origin", async () => {
  const response = await worker.fetch(request("/v1/auth/session", {
    method: "POST",
    headers: { Origin: "https://app.sahroud.example" }
  }), {
    FIREBASE_PROJECT_ID: "sahroud-central-test",
    CORS_ALLOWED_ORIGINS: "https://app.sahroud.example"
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "authentication_required");
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.sahroud.example");
  assert.equal(response.headers.get("vary"), "Origin");
});

test("unexpected API errors preserve CORS headers without exposing internals", async () => {
  const response = await worker.fetch(request("/v1/auth/session", {
    method: "POST",
    headers: { Origin: "https://app.sahroud.example", Authorization: "Bearer malformed" }
  }), {
    FIREBASE_PROJECT_ID: "sahroud-central-test",
    CORS_ALLOWED_ORIGINS: "https://app.sahroud.example"
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.sahroud.example");
  assert.equal((await response.json()).error, "invalid_identity_token");
});

test("ads overview requires Firebase authentication", async () => {
  const response = await worker.fetch(request("/v1/ads/overview", { headers: { "X-SAHROUD-ACCOUNT": "00000000-0000-4000-8000-000000000001" } }), {
    FIREBASE_PROJECT_ID: "sahroud-central-test",
    CORE_DB: mockDatabase()
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "authentication_required");
});

test("ads customer and contract endpoints never allow unauthenticated access", async () => {
  for (const path of ["/v1/ads/customers", "/v1/ads/contracts"]) {
    const response = await worker.fetch(request(path), {
      FIREBASE_PROJECT_ID: "sahroud-central-test",
      CORE_DB: mockDatabase()
    });
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error, "authentication_required", path);
  }
});

test("advertising create routes reject unauthenticated writes", async () => {
  for (const path of ["/v1/ads/customers", "/v1/ads/contracts"]) {
    const response = await worker.fetch(request(path, { method: "POST", body: "{}" }), {
      FIREBASE_PROJECT_ID: "sahroud-central-test",
      CORE_DB: mockDatabase()
    });
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error, "authentication_required", path);
  }
});

test("CORS preflight advertises the explicit advertising account header", async () => {
  const response = await worker.fetch(request("/v1/ads/overview", {
    method: "OPTIONS",
    headers: {
      Origin: "https://sahroud.github.io",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "authorization,x-sahroud-account"
    }
  }), { CORS_ALLOWED_ORIGINS: "https://sahroud.github.io" });
  assert.equal(response.status, 204);
  assert.match(response.headers.get("access-control-allow-headers"), /X-SAHROUD-ACCOUNT/);
});


test("customer input requires a bounded name and validates optional contact fields", () => {
  assert.deepEqual(validateCustomerInput({
    display_name: "  شرکت نمونه  ",
    contact_name: "مدیر فروش",
    email: "sales@example.com",
    phone: "+982112345678"
  }), {
    display_name: "شرکت نمونه",
    contact_name: "مدیر فروش",
    email: "sales@example.com",
    phone: "+982112345678"
  });
  assert.throws(() => validateCustomerInput({ display_name: " " }), /invalid_display_name/);
  assert.throws(() => validateCustomerInput({ display_name: "مشتری", email: "not-an-email" }), /invalid_email/);
  assert.throws(() => validateCustomerInput({ display_name: "مشتری", phone: "call me" }), /invalid_phone/);
  assert.throws(() => validateContractInput({
    customer_id: "00000000-0000-4000-8000-00000000000z",
    contract_code: "AD-BAD-ID",
    starts_at: "2026-12-10",
    ends_at: "2027-01-10"
  }), /invalid_customer_id/);
});

test("contract input enforces date order, integer price and renewal bounds", () => {
  const valid = validateContractInput({
    customer_id: "00000000-0000-4000-8000-000000000001",
    contract_code: "AD-1406-01",
    starts_at: "2026-12-10",
    ends_at: "2027-01-10",
    price_minor: 2500000,
    auto_renew_enabled: true
  });
  assert.equal(valid.currency, "IRR");
  assert.equal(valid.renewal_mode, "automatic");
  assert.equal(valid.auto_renew_enabled, 1);
  assert.equal(valid.status, undefined);
  assert.throws(() => validateContractInput({
    customer_id: "00000000-0000-4000-8000-000000000001",
    contract_code: "AD-01",
    starts_at: "2027-02-01",
    ends_at: "2027-01-01"
  }), /contract_end_must_follow_start/);
  assert.throws(() => validateContractInput({
    customer_id: "00000000-0000-4000-8000-000000000001",
    contract_code: "AD-02",
    starts_at: "2026-12-10",
    ends_at: "2027-01-10",
    price_minor: 1.5
  }), /invalid_price_minor/);
  assert.throws(() => validateContractInput({
    customer_id: "00000000-0000-4000-8000-000000000001",
    contract_code: "AD-03",
    starts_at: "2026-12-10",
    ends_at: "2027-01-10",
    renewal_period_days: 0
  }), /invalid_renewal_period_days/);
});

test("contract date parser rejects impossible calendar dates", () => {
  assert.equal(normalizeContractDate("2026-12-10", "starts_at"), "2026-12-10T00:00:00.000Z");
  assert.throws(() => normalizeContractDate("2026-02-30", "starts_at"), /invalid_starts_at/);
});

test("advertising JSON parser rejects malformed, non-object and oversized bodies", async () => {
  await assert.rejects(readAdsJson(request("/v1/ads/customers", {
    method: "POST",
    body: "{bad"
  })), /invalid_json/);
  await assert.rejects(readAdsJson(request("/v1/ads/customers", {
    method: "POST",
    body: "[]"
  })), /invalid_request_body/);
  await assert.rejects(readAdsJson(request("/v1/ads/customers", {
    method: "POST",
    headers: { "content-length": "20000" },
    body: "{}"
  })), /request_body_too_large/);
});

test("all advertising read routes require authentication before accessing tenant data", async () => {
  for (const path of ["/v1/ads/overview", "/v1/ads/customers", "/v1/ads/contracts", "/v1/ads/campaigns"]) {
    const db = mockDatabase();
    const response = await worker.fetch(request(path, {
      headers: { "X-SAHROUD-ACCOUNT": "00000000-0000-4000-8000-000000000001" }
    }), {
      FIREBASE_PROJECT_ID: "sahroud-central-test",
      CORE_DB: db
    });
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error, "authentication_required", path);
  }
});

test("customer and contract writes require authentication before reading request bodies", async () => {
  for (const path of ["/v1/ads/customers", "/v1/ads/contracts"]) {
    const response = await worker.fetch(request(path, {
      method: "POST",
      headers: { "X-SAHROUD-ACCOUNT": "00000000-0000-4000-8000-000000000001" },
      body: JSON.stringify({})
    }), {
      FIREBASE_PROJECT_ID: "sahroud-central-test",
      CORE_DB: mockDatabase()
    });
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error, "authentication_required", path);
  }
});


function adsAuthorizationDatabase(row) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; calls.push({ sql, values }); return this; },
        async first() {
          if (sql.includes("JOIN ad_platform_admins pa")) return null;
          return row;
        }
      };
    }
  };
}

test("advertising account authorization accepts only owner and admin memberships", async () => {
  for (const role of ["owner", "admin"]) {
    const db = adsAuthorizationDatabase({
      principal_id: "principal-1",
      account_id: "00000000-0000-4000-8000-000000000001",
      role
    });
    const actor = await resolveAdsManagerAccount(
      { CORE_DB: db },
      { subject: "firebase-subject-1" },
      "00000000-0000-4000-8000-000000000001"
    );
    assert.deepEqual(actor, {
      principalId: "principal-1",
      accountId: "00000000-0000-4000-8000-000000000001",
      role
    });
    assert.deepEqual(db.calls[0].values, [
      "firebase-subject-1",
      "00000000-0000-4000-8000-000000000001"
    ]);
    assert.match(db.calls[0].sql, /p\.status = 'active'/);
    assert.match(db.calls[0].sql, /am\.status = 'active'/);
    assert.match(db.calls[0].sql, /a\.status = 'active'/);
  }
});

test("advertising account authorization rejects member roles and accounts without membership", async () => {
  await assert.rejects(
    resolveAdsManagerAccount(
      { CORE_DB: adsAuthorizationDatabase({
        principal_id: "principal-1",
        account_id: "00000000-0000-4000-8000-000000000001",
        role: "member"
      }) },
      { subject: "firebase-subject-1" },
      "00000000-0000-4000-8000-000000000001"
    ),
    error => error.status === 403 && error.message === "ads_manager_role_required"
  );
  await assert.rejects(
    resolveAdsManagerAccount(
      { CORE_DB: adsAuthorizationDatabase(null) },
      { subject: "firebase-subject-1" },
      "00000000-0000-4000-8000-000000000001"
    ),
    error => error.status === 403 && error.message === "account_access_denied"
  );
});


test("platform advertising operator grant authorizes a selected active account without membership", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; calls.push({ sql, values }); return this; },
        async first() {
          if (sql.includes("FROM account_identities ai JOIN principals p JOIN account_memberships")) return null;
          if (sql.includes("JOIN ad_platform_admins pa")) return {
            principal_id: "platform-principal",
            account_id: "00000000-0000-4000-8000-000000000001"
          };
          return null;
        }
      };
    }
  };
  const actor = await resolveAdsManagerAccount(
    { CORE_DB: db },
    { subject: "firebase-platform-user" },
    "00000000-0000-4000-8000-000000000001"
  );
  assert.deepEqual(actor, {
    principalId: "platform-principal",
    accountId: "00000000-0000-4000-8000-000000000001",
    role: "platform_admin"
  });
  assert.match(calls[1].sql, /pa\.status = 'active'/);
  assert.match(calls[1].sql, /a\.id = \? AND a\.status = 'active'/);
  assert.deepEqual(calls[1].values, [
    "00000000-0000-4000-8000-000000000001",
    "firebase-platform-user"
  ]);
});

test("revoked platform operator and ordinary account member cannot gain global advertising access", async () => {
  for (const membership of [
    { principal_id: "ordinary-principal", account_id: "00000000-0000-4000-8000-000000000001", role: "member" },
    null
  ]) {
    const db = {
      prepare(sql) {
        let values = [];
        return {
          bind(...args) { values = args; return this; },
          async first() {
            if (sql.includes("FROM account_identities ai JOIN principals p JOIN account_memberships")) return membership;
            if (sql.includes("JOIN ad_platform_admins pa")) return null;
            return null;
          }
        };
      }
    };
    await assert.rejects(
      resolveAdsManagerAccount(
        { CORE_DB: db },
        { subject: "firebase-ordinary-user" },
        "00000000-0000-4000-8000-000000000001"
      ),
      error => error.status === 403 && error.message === (membership ? "ads_manager_role_required" : "account_access_denied")
    );
  }
});

test("advertising account authorization rejects malformed account IDs and missing D1", async () => {
  await assert.rejects(
    resolveAdsManagerAccount({ CORE_DB: adsAuthorizationDatabase(null) }, { subject: "s" }, "not-a-uuid"),
    error => error.status === 400 && error.message === "account_context_required"
  );
  await assert.rejects(
    resolveAdsManagerAccount({ CORE_DB: adsAuthorizationDatabase(null) }, { subject: "s" }, "00000000-0000-4000-8000-00000000000z"),
    error => error.status === 400 && error.message === "account_context_required"
  );
  await assert.rejects(
    resolveAdsManagerAccount({}, { subject: "s" }, "00000000-0000-4000-8000-000000000001"),
    error => error.status === 503 && error.message === "core_database_not_configured"
  );
});


function mutationDatabase({ customer = { id: "customer-1" }, duplicate = null, failBatch = null } = {}) {
  const prepared = [];
  const batches = [];
  return {
    prepared,
    batches,
    prepare(sql) {
      let values = [];
      const statement = {
        sql,
        bind(...args) { values = args; return this; },
        async first() {
          if (sql.includes("FROM ad_customers WHERE id = ? AND account_id = ?")) return customer;
          if (sql.includes("FROM ad_contracts WHERE contract_code = ?")) return duplicate;
          return null;
        },
        values: () => values
      };
      prepared.push(statement);
      return statement;
    },
    async batch(statements) {
      if (failBatch) throw failBatch;
      batches.push(statements.map(statement => ({ sql: statement.sql, values: statement.values() })));
      return [];
    }
  };
}

test("customer persistence writes account-scoped customer and success audit atomically", async () => {
  const db = mutationDatabase();
  const actor = { principalId: "principal-1", accountId: "account-1" };
  const input = { display_name: "شرکت نمونه", contact_name: null, email: null, phone: null };
  const result = await persistAdsCustomer({ CORE_DB: db }, actor, input);
  assert.equal(result.customer.display_name, "شرکت نمونه");
  assert.equal(result.customer.status, "active");
  assert.equal(result.account_id, "account-1");
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
  assert.match(db.batches[0][0].sql, /INSERT INTO ad_customers/);
  assert.equal(db.batches[0][0].values[1], "account-1");
  assert.match(db.batches[0][1].sql, /INSERT INTO ad_audit_events/);
  assert.equal(db.batches[0][1].values[1], "principal-1");
  assert.match(db.batches[0][1].sql, /'customer\.created'/);
  assert.equal(JSON.parse(db.batches[0][1].values[3]).account_id, "account-1");
});

test("contract persistence verifies customer account and records a draft plus audit atomically", async () => {
  const db = mutationDatabase();
  const actor = { principalId: "principal-1", accountId: "account-1" };
  const input = {
    customer_id: "customer-1", contract_code: "AD-1406-01",
    starts_at: "2026-12-10T00:00:00.000Z", ends_at: "2027-01-10T00:00:00.000Z",
    price_minor: 2500000, currency: "IRR", renewal_mode: "automatic",
    renewal_period_days: 30, auto_renew_enabled: 1, notes: null
  };
  const result = await persistAdsContract({ CORE_DB: db }, actor, input);
  assert.equal(result.contract.status, "draft");
  assert.equal(result.contract.auto_renew_enabled, 1);
  assert.equal(result.account_id, "account-1");
  assert.match(db.prepared[0].sql, /account_id = \? AND status = 'active'/);
  assert.deepEqual(db.prepared[0].values(), ["customer-1", "account-1"]);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
  assert.match(db.batches[0][0].sql, /INSERT INTO ad_contracts/);
  assert.match(db.batches[0][0].sql, /'draft'/);
  assert.equal(db.batches[0][0].values[1], "customer-1");
  assert.match(db.batches[0][1].sql, /INSERT INTO ad_audit_events/);
  assert.equal(db.batches[0][1].values[1], "principal-1");
  assert.match(db.batches[0][1].sql, /'contract\.created'/);
  assert.equal(JSON.parse(db.batches[0][1].values[4]).initial_status, "draft");
});

test("contract persistence refuses a customer outside the selected account", async () => {
  const db = mutationDatabase({ customer: null });
  await assert.rejects(
    persistAdsContract({ CORE_DB: db }, { principalId: "principal-1", accountId: "account-1" }, {
      customer_id: "customer-other-account", contract_code: "AD-OTHER"
    }),
    error => error.status === 404 && error.message === "customer_not_found_in_account"
  );
  assert.equal(db.batches.length, 0);
});

test("contract persistence rejects duplicate codes before mutation", async () => {
  const db = mutationDatabase({ duplicate: { id: "existing-contract" } });
  await assert.rejects(
    persistAdsContract({ CORE_DB: db }, { principalId: "principal-1", accountId: "account-1" }, {
      customer_id: "customer-1", contract_code: "AD-DUP"
    }),
    error => error.status === 409 && error.message === "contract_code_already_exists"
  );
  assert.equal(db.batches.length, 0);
});

test("customer and contract audit records share the D1 batch with their data writes", async () => {
  const failure = new Error("simulated D1 batch failure");
  const db = mutationDatabase({ failBatch: failure });
  await assert.rejects(
    persistAdsCustomer({ CORE_DB: db }, { principalId: "p", accountId: "a" }, {
      display_name: "نمونه", contact_name: null, email: null, phone: null
    }),
    /simulated D1 batch failure/
  );
  assert.equal(db.batches.length, 0);
});


function scopedReadDatabase({ firstRow = null, rows = [] } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; calls.push({ sql, values }); return this; },
        async first() { return firstRow; },
        async all() { return { results: rows }; }
      };
    }
  };
}

test("advertising overview read binds the selected account to every aggregate", async () => {
  const accountId = "account-A";
  const expected = { customers: 3, active_contracts: 2, pending_review: 1, published_campaigns: 4 };
  const db = scopedReadDatabase({ firstRow: expected });
  assert.deepEqual(await readAdsOverview({ CORE_DB: db }, accountId), expected);
  assert.deepEqual(db.calls[0].values, [accountId, accountId, accountId, accountId]);
  assert.equal((db.calls[0].sql.match(/account_id = \?/g) || []).length, 4);
  assert.equal((db.calls[0].sql.match(/cu\.account_id = \?/g) || []).length, 3);
});

test("advertising customer and contract reads are constrained to the selected account", async () => {
  const accountId = "account-B";
  const customerRows = [{ id: "customer-B", display_name: "Customer B" }];
  const contractRows = [{ id: "contract-B", customer_id: "customer-B" }];
  const customerDb = scopedReadDatabase({ rows: customerRows });
  const contractDb = scopedReadDatabase({ rows: contractRows });

  assert.deepEqual(await readAdsCustomers({ CORE_DB: customerDb }, accountId), customerRows);
  assert.deepEqual(await readAdsContracts({ CORE_DB: contractDb }, accountId), contractRows);

  assert.deepEqual(customerDb.calls[0].values, [accountId]);
  assert.match(customerDb.calls[0].sql, /FROM ad_customers WHERE account_id = \?/);
  assert.deepEqual(contractDb.calls[0].values, [accountId]);
  assert.match(contractDb.calls[0].sql, /JOIN ad_customers cu ON cu\.id = c\.customer_id WHERE cu\.account_id = \?/);
});


test("advertising campaign read is constrained to the selected account", async () => {
  const accountId = "account-C";
  const campaignRows = [{ id: "campaign-C", name: "Campaign C", status: "pending_review" }];
  const db = scopedReadDatabase({ rows: campaignRows });
  assert.deepEqual(await readAdsCampaigns({ CORE_DB: db }, accountId), campaignRows);
  assert.deepEqual(db.calls[0].values, [accountId]);
  assert.match(db.calls[0].sql, /FROM ad_campaigns ca/);
  assert.match(db.calls[0].sql, /JOIN ad_customers cu ON cu\.id = c\.customer_id/);
  assert.match(db.calls[0].sql, /WHERE cu\.account_id = \?/);
});


test("campaign review input accepts only approve or reject and requires a rejection reason", () => {
  assert.deepEqual(validateCampaignReviewInput({ action: "approve" }), { action: "approve", reason: null });
  assert.deepEqual(validateCampaignReviewInput({ action: "reject", reason: "تصویر با ضوابط تطبیق ندارد" }), {
    action: "reject", reason: "تصویر با ضوابط تطبیق ندارد"
  });
  assert.throws(() => validateCampaignReviewInput({ action: "publish" }), /invalid_review_action/);
  assert.throws(() => validateCampaignReviewInput({ action: "reject", reason: " " }), /invalid_reason/);
  assert.throws(() => validateCampaignReviewInput({ action: "reject", reason: "x".repeat(1001) }), /invalid_reason/);
});

test("campaign submit and review routes require authentication before mutation", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  for (const [path, body] of [
    [`/v1/ads/campaigns/${id}/submit-review`, "{}"],
    [`/v1/ads/campaigns/${id}/review`, JSON.stringify({ action: "approve" })]
  ]) {
    const response = await worker.fetch(request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SAHROUD-ACCOUNT": id },
      body
    }), {
      FIREBASE_PROJECT_ID: "sahroud-central-test",
      CORE_DB: mockDatabase()
    });
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error, "authentication_required", path);
  }
});

test("campaign approval is not a publication route", async () => {
  const response = await worker.fetch(request("/v1/ads/campaigns/00000000-0000-4000-8000-000000000001/publish", {
    method: "POST", body: "{}"
  }), { CORE_DB: mockDatabase() });
  assert.equal(response.status, 405);
  assert.equal((await response.json()).error, "method_not_allowed");
});

test("advertising campaign mutations remain disabled", async () => {
  const response = await worker.fetch(request("/v1/ads/campaigns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "must-not-create" })
  }), {
    CORS_ALLOWED_ORIGINS: "https://admin.example",
    CORE_DB: mockDatabase()
  });
  assert.equal(response.status, 405);
  assert.equal((await response.json()).error, "method_not_allowed");
});
