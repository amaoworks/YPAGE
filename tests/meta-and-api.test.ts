import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.YPAGE_DB_PATH = ":memory:";
process.env.DEV_AUTH_BYPASS = "true";

const { extractHtmlMeta } = await import("@/lib/meta");
const { formatApiError } = await import("@/lib/client/api");
const { assertCanDeleteAccount, passwordResetInput, usernameParam } = await import("@/lib/directory");
const healthRoute = await import("@/app/api/health/route");
const dashboardRoute = await import("@/app/api/dashboard/route");
const groupsRoute = await import("@/app/api/groups/route");
const groupItemRoute = await import("@/app/api/groups/[id]/route");
const appsRoute = await import("@/app/api/apps/route");
const appItemRoute = await import("@/app/api/apps/[id]/route");
const settingsRoute = await import("@/app/api/settings/route");
const exportRoute = await import("@/app/api/backup/export/route");
const importRoute = await import("@/app/api/backup/import/route");

function jsonReq(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("HTML meta extraction", () => {
  it("extracts title, og:title, and description cleanly", () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>  My   App  </title>
          <meta name="description" content="  Self-hosted   dashboard  " />
        </head>
        <body><h1>Hello</h1></body>
      </html>
    `;
    assert.deepEqual(extractHtmlMeta(html), {
      title: "My App",
      description: "Self-hosted dashboard",
    });

    const ogHtml = `
      <html><head>
        <title>Fallback</title>
        <meta property="og:title" content="Preferred OG Title" />
        <meta property="og:description" content="OG Summary" />
      </head></html>
    `;
    assert.deepEqual(extractHtmlMeta(ogHtml), {
      title: "Preferred OG Title",
      description: "OG Summary",
    });

    assert.deepEqual(extractHtmlMeta("<html><body>No meta</body></html>"), {
      title: "",
      description: "",
    });
  });
});

describe("directory user management guards", () => {
  it("blocks deleting reserved or owner accounts and validates inputs", () => {
    assert.throws(() => assertCanDeleteAccount("ypage-service", "admin"), /内部账号/);
    assert.throws(() => assertCanDeleteAccount("ADMIN", "admin"), /管理员/);
    assert.doesNotThrow(() => assertCanDeleteAccount("alice", "admin"));

    assert.equal(passwordResetInput.safeParse({ password: "short" }).success, false);
    assert.equal(passwordResetInput.safeParse({ password: "long-enough-password" }).success, true);
    assert.equal(usernameParam.safeParse("alice.01_test-user").success, true);
    assert.equal(usernameParam.safeParse("bad)(uid=*").success, false);
    assert.equal(usernameParam.safeParse("ypage-service").success, false);
  });

  it("localizes API error payloads consistently", () => {
    assert.equal(formatApiError(null, "兜底错误"), "兜底错误");
    assert.equal(formatApiError({ error: { code: "unauthorized", message: "Sign in required" } }), "登录已过期，正在重新登录…");
    assert.equal(
      formatApiError({ error: { code: "invalid_input", details: [{ path: ["url"], message: "请填写有效地址" }] } }),
      "地址 URL：请填写有效地址",
    );
  });
});

describe("REST API route handlers", () => {
  it("supports health, dashboard, CRUD, settings, backup export/import, and validation errors", async () => {
    const health = await healthRoute.GET();
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });

    const dash = await dashboardRoute.GET(jsonReq("http://localhost:3000/api/dashboard", "GET"));
    assert.equal(dash.status, 200);
    const dashBody = (await dash.json()) as { groups: { id: string }[] };
    assert.ok(dashBody.groups.length >= 1);

    // Unsupported media type returns 415 in Chinese.
    const badCt = await groupsRoute.POST(
      new Request("http://localhost:3000/api/groups", {
        method: "POST",
        headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "text/plain" },
        body: "{}",
      }),
    );
    assert.equal(badCt.status, 415);
    assert.match(((await badCt.json()) as { error: { message: string } }).error.message, /application\/json/);

    // Create, update, and delete a group & app via route handlers.
    const createdGroupRes = await groupsRoute.POST(
      jsonReq("http://localhost:3000/api/groups", "POST", { name: "API Test Group", icon: "🚀" }),
    );
    assert.equal(createdGroupRes.status, 201);
    const createdGroup = (await createdGroupRes.json()) as { id: string; name: string };

    const patchedGroupRes = await groupItemRoute.PATCH(
      jsonReq(`http://localhost:3000/api/groups/${createdGroup.id}`, "PATCH", { description: "Updated" }),
      { params: Promise.resolve({ id: createdGroup.id }) },
    );
    assert.equal(patchedGroupRes.status, 200);

    const createdAppRes = await appsRoute.POST(
      jsonReq("http://localhost:3000/api/apps", "POST", {
        groupId: createdGroup.id,
        name: "API App",
        url: "https://api-app.example.com",
      }),
    );
    assert.equal(createdAppRes.status, 201);
    const createdApp = (await createdAppRes.json()) as { id: string };

    const patchedAppRes = await appItemRoute.PATCH(
      jsonReq(`http://localhost:3000/api/apps/${createdApp.id}`, "PATCH", { ssoEnabled: true }),
      { params: Promise.resolve({ id: createdApp.id }) },
    );
    assert.equal(patchedAppRes.status, 200);
    assert.equal(((await patchedAppRes.json()) as { ssoEnabled: boolean }).ssoEnabled, true);

    const settingsRes = await settingsRoute.PATCH(
      jsonReq("http://localhost:3000/api/settings", "PATCH", { siteTitle: "API Portal" }),
    );
    assert.equal(settingsRes.status, 200);
    assert.equal(((await settingsRes.json()) as { siteTitle: string }).siteTitle, "API Portal");

    const exportRes = await exportRoute.GET(jsonReq("http://localhost:3000/api/backup/export", "GET"));
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get("Content-Disposition") ?? "", /attachment; filename="ypage-backup-/);
    const snapshot = await exportRes.json();

    const delAppRes = await appItemRoute.DELETE(
      jsonReq(`http://localhost:3000/api/apps/${createdApp.id}`, "DELETE"),
      { params: Promise.resolve({ id: createdApp.id }) },
    );
    assert.equal(delAppRes.status, 204);

    const importRes = await importRoute.POST(
      jsonReq("http://localhost:3000/api/backup/import", "POST", { mode: "merge", backup: snapshot }),
    );
    assert.equal(importRes.status, 200);

    const delGroupRes = await groupItemRoute.DELETE(
      jsonReq(`http://localhost:3000/api/groups/${createdGroup.id}`, "DELETE"),
      { params: Promise.resolve({ id: createdGroup.id }) },
    );
    assert.equal(delGroupRes.status, 204);
  });
});
