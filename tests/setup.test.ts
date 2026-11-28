import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { parse } from "yaml";

process.env.YPAGE_MANAGED = "true";
process.env.YPAGE_DB_PATH = ":memory:";
const { proxy } = await import("../src/proxy.ts");
const { assertSetupAccess, accountInput, setupInput } = await import("../src/lib/directory.ts");
const { installation, isDirectoryOwner } = await import("../src/lib/installation.ts");
const { getDb } = await import("../src/lib/db/index.ts");
const { migratePublicUrl } = await import("../src/lib/public-url.ts");

test("first visit reaches setup on the browser's host and port", async () => {
  const result = await proxy(new NextRequest("http://localhost:3000/", { headers: { host: "localhost:8190" } }));
  assert.equal(result.status, 302);
  assert.equal(result.headers.get("Location"), "http://localhost:8190/setup");
});

test("setup requires HTTPS issuer and excludes the internal bind account", () => {
  const input = { site: "https://home.example.org", issuer: "https://pass.example.org", username: "owner", password: "test-password" };
  assert.equal(setupInput.safeParse(input).success, true);
  assert.equal(setupInput.parse({ ...input, issuer: undefined }).issuer, input.site);
  assert.equal(setupInput.parse({ ...input, issuer: input.site }).issuer, input.site);
  assert.equal(setupInput.safeParse({ ...input, issuer: undefined, site: "bad-url" }).success, false);
  assert.equal(setupInput.safeParse({ ...input, issuer: "http://127.0.0.1:3001" }).success, false);
  assert.equal(accountInput.safeParse({ ...input, username: "YPAGE-SERVICE" }).success, false);
});

test("a shared domain forwards only PASS paths and keeps portal APIs private", async () => {
  const db = getDb();
  db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
    .run("https://home.example.org", "https://home.example.org", "owner", "client-test", "session-test");
  try {
    const request = (path: string) => new NextRequest("https://home.example.org" + path, { headers: { host: "home.example.org" } });
    for (const path of ["/.well-known/openid-configuration", "/oidc/authorize?ticket=abc", "/api/user/login", "/assets/main.js"]) {
      assert.equal((await proxy(request(path))).headers.get("x-middleware-rewrite"), "http://tinyauth:3000" + path);
    }
    assert.equal((await proxy(request("/api/dashboard"))).status, 401);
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

test("a one-time public URL updates both origins and the YPAGE callback", () => {
  const folder = mkdtempSync(join(tmpdir(), "ypage-public-url-"));
  const file = join(folder, "tinyauth.yaml");
  const db = getDb();
  db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, ?, ?, 1)")
    .run("https://old.example.org", "https://pass.example.org", "owner", "client-test", "session-test");
  const original = `appUrl: https://pass.example.org
oidc:
  clients:
    ypage:
      clientSecret: client-test
      trustedRedirectUris: [https://old.example.org/api/auth/callback, https://other.example.org/callback]
    another:
      clientSecret: another-secret
      trustedRedirectUris: [https://other.example.org/login]
`;
  try {
    process.env.YPAGE_PUBLIC_URL = "http://new.example.org";
    assert.throws(() => migratePublicUrl(file), /HTTPS/);
    process.env.YPAGE_PUBLIC_URL = "https://new.example.org/";
    writeFileSync(file, "oidc: {}\n");
    assert.throws(() => migratePublicUrl(file), /callback/);
    assert.equal(installation()?.site, "https://old.example.org");

    writeFileSync(file, original);
    migratePublicUrl(file);
    const saved = installation()!;
    assert.equal(saved.site, "https://new.example.org");
    assert.equal(saved.issuer, saved.site);
    assert.equal(saved.sessionSecret, "session-test");
    assert.equal(saved.clientSecret, "client-test");
    assert.equal(saved.owner, "owner");
    const rewritten = readFileSync(file, "utf8");
    const config = parse(rewritten);
    assert.equal(config.appUrl, saved.site);
    assert.equal(config.oidc.clients.ypage.clientSecret, "client-test");
    assert.deepEqual(config.oidc.clients.ypage.trustedRedirectUris, [
      saved.site + "/api/auth/callback", "https://other.example.org/callback",
    ]);
    assert.deepEqual(config.oidc.clients.another, parse(original).oidc.clients.another);

    delete process.env.YPAGE_PUBLIC_URL;
    migratePublicUrl(file);
    assert.equal(installation()?.site, saved.site);
    assert.equal(readFileSync(file, "utf8"), rewritten);
  } finally {
    delete process.env.YPAGE_PUBLIC_URL;
    db.exec("DELETE FROM installation");
    rmSync(folder, { recursive: true, force: true });
  }
});
