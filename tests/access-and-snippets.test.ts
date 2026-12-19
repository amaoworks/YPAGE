import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { buildSnippet } from "@/lib/oidc/snippets";
import { suggestCallbackUrl } from "@/lib/view";
import { loginError } from "@/lib/auth/login-error";

test("external sessions need the exact configured subject for catalog and site management", async () => {
  process.env.YPAGE_DB_PATH = ":memory:";
  const { portalAccess, catalogSubject } = await import("@/lib/catalog-access");
  const user = { sub: "user-123", username: "owner", name: "owner" };
  const readOnly = { isOwner: false, canManageSite: false, canEditCatalog: false };
  delete process.env.OIDC_ADMIN_SUB;
  assert.deepEqual(portalAccess(user), readOnly);
  process.env.OIDC_ADMIN_SUB = "USER-123";
  assert.deepEqual(portalAccess(user), readOnly);
  assert.equal(catalogSubject(user), "");
  process.env.OIDC_ADMIN_SUB = user.sub;
  assert.deepEqual(portalAccess(user), { isOwner: false, canManageSite: true, canEditCatalog: true });
  assert.equal(catalogSubject(user), undefined);
});

test("login failures keep API JSON and provide only safe local retry links to browsers", async () => {
  const req = new Request("https://home.example.org", { headers: { Accept: "text/html" } });
  const retry = loginError(req, 400, "error", "<example>", "/admin?tab=settings");
  assert.match(await retry.text(), /&lt;example&gt;.*next=%2Fadmin%3Ftab%3Dsettings/);
  assert.doesNotMatch(await loginError(req, 400, "error", "取消", "//evil.test").text(), /evil.test/);
  assert.equal((await loginError(new Request(req.url), 400, "error", "取消").json()).error.code, "error");
});

test("framework templates parse and Node discovery runs against local mock metadata", () => {
  const issuer = "https://pass.example.org";
  const oidc = { brandName: 'Pass "Team"\nTest', scope: "openid profile email groups", issuer, discoveryUrl: null };
  const app = "https://app.example.org/path";
  assert.equal(suggestCallbackUrl(app, "authjs"), "https://app.example.org/api/auth/callback/ypass");
  assert.equal(suggestCallbackUrl(app, "proxy"), "https://app.example.org/oauth2/callback");
  const run = (command: string, args: string[], input: string) => {
    const result = spawnSync(command, args, { input, encoding: "utf8", env: { ...process.env, OIDC_CLIENT_SECRET: "test" } });
    assert.equal(result.status, 0, result.stderr);
  };
  const node = buildSnippet("node", oidc);
  run(process.execPath, ["--input-type=module", "--check"], node);
  run(process.execPath, ["--input-type=module"], `
    globalThis.fetch = async () => Response.json({issuer:"${issuer}", authorization_endpoint:"${issuer}/authorize",token_endpoint:"${issuer}/token"});
    ${node}
    if (config.serverMetadata().issuer !== "${issuer}") throw Error("issuer mismatch");
  `);
  run(process.execPath, ["--check"], `const providers = [${buildSnippet("authjs", oidc)}];`);
  run("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], buildSnippet("python", oidc));
  run("sh", ["-n"], buildSnippet("proxy", oidc));
});
