import assert from "node:assert/strict";
import { test } from "node:test";
import "next/dist/server/node-environment-baseline.js";
import { adapter } from "next/dist/server/web/adapter.js";
import { NextRequest } from "next/server";

process.env.YPAGE_MANAGED = "true";
process.env.YPAGE_DB_PATH = ":memory:";
const { proxy } = await import("../src/proxy.ts");
const { assertSetupAccess, authenticate, initialize, listAccounts, setupInput } = await import("../src/lib/directory.ts");
const { installation, invalidateInstallationCache, isDirectoryOwner } = await import("../src/lib/installation.ts");
const { getDb } = await import("../src/lib/db/index.ts");
const { applyConfiguredPublicUrl } = await import("../src/lib/public-url.ts");

test("first visit redirects to setup on the browser's origin", async () => {
  for (const [url, host] of [
    ["https://0.0.0.0:3000/?from=home", "portal.example.org"],
    ["http://localhost:3000/", "localhost:8190"],
  ]) {
    const { response } = await adapter({
      page: "/proxy",
      handler: proxy,
      request: { url, method: "GET", signal: new AbortController().signal, headers: { host } },
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("Location"), "/setup");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
});

test("setup requires an HTTPS issuer", () => {
  const input = { site: "https://home.example.org", issuer: "https://pass.example.org", username: "owner", password: "test-password" };
  assert.equal(setupInput.safeParse(input).success, true);
  assert.equal(setupInput.parse({ ...input, issuer: undefined }).issuer, input.site);
  assert.equal(setupInput.parse({ ...input, issuer: input.site }).issuer, input.site);
  assert.equal(setupInput.safeParse({ ...input, issuer: undefined, site: "bad-url" }).success, false);
  assert.equal(setupInput.safeParse({ ...input, issuer: "http://127.0.0.1:3001" }).success, false);
});

test("a shared domain forwards only protocol endpoints and keeps portal APIs private", async () => {
  const db = getDb();
  db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
    .run("https://home.example.org", "https://home.example.org", "owner", "client-test", "session-test");
  try {
    const request = (path: string) => new NextRequest("https://home.example.org" + path, { headers: { host: "home.example.org" } });
    for (const path of ["/.well-known/openid-configuration", "/authorize?prompt=login", "/api/oidc/token", "/logout/confirm"]) {
      assert.equal((await proxy(request(path))).headers.get("x-middleware-rewrite"), "http://127.0.0.1:3001" + path);
    }
    assert.equal((await proxy(request("/api/dashboard"))).status, 401);
    assert.equal((await proxy(request("/api/oidc/clients"))).status, 401);
    assert.equal((await proxy(request("/oidc"))).headers.get("location"), "https://home.example.org/api/auth/login?next=%2Foidc");
  } finally {
    db.exec("DELETE FROM installation");
  }
});

test("first owner claim is local or token-protected, then closes for everyone", () => {
  const request = (host: string) => new Request("https://" + host, { headers: { host, origin: "https://" + host } });
  assert.doesNotThrow(() => assertSetupAccess(request("localhost:3000")));
  assert.throws(() => assertSetupAccess(request("portal.example.org")), /SSH/);
  process.env.YPAGE_SETUP_TOKEN = "test-token";
  try {
    assert.throws(() => assertSetupAccess(request("portal.example.org"), "incorrect"), /口令/);
    assert.doesNotThrow(() => assertSetupAccess(request("portal.example.org"), "test-token"));
    getDb().prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
      .run("https://home.example.org", "https://pass.example.org", "owner", "client-test", "session-test");
    assert.throws(() => assertSetupAccess(request("localhost"), "test-token"), /关闭/);
    assert.equal(isDirectoryOwner({ username: "member" }), false);
    assert.equal(isDirectoryOwner({ username: "owner" }), true);
  } finally {
    delete process.env.YPAGE_SETUP_TOKEN;
    getDb().exec("DELETE FROM installation");
  }
});

test("initialization atomically stores the owner with a password hash", async () => {
  const db = getDb();
  const input = setupInput.parse({
    site: "https://home.example.org", username: "Owner", password: "test-password", email: "owner@example.org",
  });
  try {
    const results = await Promise.allSettled([initialize(input), initialize(input)]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(installation()?.ready, 1);
    assert.deepEqual(listAccounts("owner"), [{ username: "owner", email: "owner@example.org", isOwner: true }]);
    const row = db.prepare("SELECT id, password_hash FROM users WHERE username = 'owner'").get()!;
    assert.match(String(row.password_hash), /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/);
    assert.equal(await authenticate("owner", "wrong-password"), undefined);
    assert.equal(await authenticate("owner", input.password), row.id);
  } finally {
    db.exec("DELETE FROM installation; DELETE FROM users;");
  }
});

test("a configured public URL updates both origins and clears issuer sessions", () => {
  const db = getDb();
  db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
    .run("https://old.example.org", "https://pass.example.org", "owner", "client-test", "session-test");
  db.prepare("INSERT INTO oidc_payloads (type, id, payload) VALUES ('Session', 'old-session', '{}')").run();
  try {
    process.env.YPAGE_PUBLIC_URL = "http://new.example.org";
    assert.throws(applyConfiguredPublicUrl, /HTTPS/);
    assert.equal(installation()?.site, "https://old.example.org");

    process.env.YPAGE_PUBLIC_URL = "https://new.example.org/";
    applyConfiguredPublicUrl();
    const saved = installation()!;
    assert.equal(saved.site, "https://new.example.org");
    assert.equal(saved.issuer, saved.site);
    assert.equal(saved.sessionSecret, "session-test");
    assert.equal(saved.clientSecret, "client-test");
    assert.equal(saved.owner, "owner");
    assert.equal(db.prepare("SELECT count(*) AS count FROM oidc_payloads").get()?.count, 0);

    delete process.env.YPAGE_PUBLIC_URL;
    applyConfiguredPublicUrl();
    assert.equal(installation()?.site, saved.site);
  } finally {
    delete process.env.YPAGE_PUBLIC_URL;
    db.exec("DELETE FROM installation; DELETE FROM oidc_payloads;");
  }
});

test("proxy attaches CSP to interactive pages and routes a separate issuer", async () => {
  const db = getDb();
  db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
    .run("https://home.example.org", "https://pass.example.org", "owner", "client-test", "session-test");
  try {
    const issuerRequest = (path: string, method = "GET") => new NextRequest("https://pass.example.org" + path, {
      method, headers: { host: "pass.example.org" },
    });
    const passResp = await proxy(issuerRequest("/.well-known/openid-configuration"));
    assert.equal(passResp.headers.get("x-middleware-rewrite"), "http://127.0.0.1:3001/.well-known/openid-configuration");
    const interaction = "/interaction/abcdefghijklmnopqrstuvwxyz";
    const page = await proxy(issuerRequest(interaction));
    assert.equal(page.headers.get("referrer-policy"), "same-origin");
    assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    assert.match(page.headers.get("content-security-policy") ?? "", /form-action 'self'/);
    assert.equal((await proxy(issuerRequest(interaction, "POST"))).headers.get("x-middleware-rewrite"), "http://127.0.0.1:3001" + interaction);

    const healthResp = await proxy(new NextRequest("https://home.example.org/api/health", { headers: { host: "home.example.org" } }));
    assert.match(healthResp.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.match(healthResp.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);

    const setupResp = await proxy(new NextRequest("https://home.example.org/setup", { headers: { host: "home.example.org" } }));
    assert.match(setupResp.headers.get("content-security-policy") ?? "", /object-src 'none'/);
  } finally {
    db.exec("DELETE FROM installation");
  }
});

test("installation() caches ready records on file DB and invalidates cleanly", () => {
  const prevPath = process.env.YPAGE_DB_PATH;
  const db = getDb();
  process.env.YPAGE_DB_PATH = "simulated-file-db";
  invalidateInstallationCache();
  db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
    .run("https://cached.example.org", "https://cached.example.org", "owner", "c-secret", "s-secret");
  try {
    assert.equal(installation()?.site, "https://cached.example.org");
    // Direct DB edit stays cached until explicitly invalidated.
    db.prepare("UPDATE installation SET site = ? WHERE id = 1").run("https://updated.example.org");
    assert.equal(installation()?.site, "https://cached.example.org");
    invalidateInstallationCache();
    assert.equal(installation()?.site, "https://updated.example.org");
  } finally {
    invalidateInstallationCache();
    db.exec("DELETE FROM installation");
    if (prevPath === undefined) delete process.env.YPAGE_DB_PATH;
    else process.env.YPAGE_DB_PATH = prevPath;
  }
});
