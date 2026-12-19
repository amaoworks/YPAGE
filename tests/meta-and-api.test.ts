import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { maxBackupBytes } from "@/lib/backup";

process.env.YPAGE_DB_PATH = ":memory:";
process.env.DEV_AUTH_BYPASS = "true";

const { extractHtmlMeta, fetchPageMeta } = await import("@/lib/meta");
const { getFavicon } = await import("@/lib/favicon");
const { formatApiError } = await import("@/lib/client/api");
const { deleteAccount, passwordResetInput, usernameParam } = await import("@/lib/directory");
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
  it("fetches a local service title on an arbitrary port", async () => {
    await using server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" }).end("<title>My NAS</title>");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const meta = await fetchPageMeta(`http://127.0.0.1:${address.port}/`);
    assert.equal(meta.title, "My NAS");
  });

  it("downloads SVG favicons directly instead of falling back", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';
    await using server = createServer((req, res) => {
      if (req.url === "/icon.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(svg);
      } else {
        res.writeHead(200, { "Content-Type": "text/html" })
          .end('<html><head><link rel="icon" type="image/svg+xml" href="/icon.svg"></head></html>');
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const icon = await getFavicon(`http://127.0.0.1:${address.port}/`);
    assert.equal(icon.type, "image/svg+xml");
    assert.equal(icon.isFallback, undefined);
    assert.equal(Buffer.from(icon.body).toString("utf-8"), svg);
  });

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
  it("blocks deleting the owner account and validates inputs", () => {
    assert.throws(() => deleteAccount("ADMIN", "admin"), /管理员/);

    assert.equal(passwordResetInput.safeParse({ password: "short" }).success, false);
    assert.equal(passwordResetInput.safeParse({ password: "long-enough-password" }).success, true);
    assert.equal(usernameParam.safeParse("alice.01_test-user").success, true);
    assert.equal(usernameParam.safeParse("bad)(uid=*").success, false);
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
  it("keeps a group and a new app when a deferred empty-group delete commits", async () => {
    const base = "http://localhost:3000/api";
    const group = await (await groupsRoute.POST(jsonReq(base + "/groups", "POST", { name: "Empty group" }))).json();
    const url = base + "/groups/" + group.id + "?onlyIfEmpty=true";
    const params = { params: Promise.resolve({ id: group.id }) };
    const app = await (await appsRoute.POST(jsonReq(base + "/apps", "POST", {
      name: "Added before delete", groupId: group.id, url: "https://example.org",
    }))).json();
    assert.equal((await groupItemRoute.DELETE(jsonReq(url.replace("true", "invalid"), "DELETE"), params)).status, 400);
    const conflict = await groupItemRoute.DELETE(jsonReq(url, "DELETE"), params);
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).error.code, "group_not_empty");
    const apps = await (await appsRoute.GET(jsonReq(base + "/apps?groupId=" + group.id, "GET"))).json();
    assert.deepEqual(apps.map((item: { id: string }) => item.id), [app.id]);
    await appItemRoute.DELETE(jsonReq(base + "/apps/" + app.id, "DELETE"), { params: Promise.resolve({ id: app.id }) });
    assert.equal((await groupItemRoute.DELETE(jsonReq(url, "DELETE"), params)).status, 204);
    assert.equal((await groupItemRoute.DELETE(jsonReq(url, "DELETE"), params)).status, 404);
  });

  it("imports a full 5 MiB JSON file in both modes and rejects an extra byte", async () => {
    const url = "http://localhost:3000/api/backup/import";
    const snapshot = await (await exportRoute.GET(jsonReq(url, "GET"))).json();
    const json = JSON.stringify(snapshot);
    const exact = json + " ".repeat(maxBackupBytes - Buffer.byteLength(json));
    const post = (mode: string, body: string, token = "") => importRoute.POST(new Request(url + "?mode=" + mode, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Import-Preview": token }, body,
    }));
    for (const mode of ["replace", "merge"]) {
      const { token } = await (await post(mode + "&preview=true", exact)).json();
      assert.equal((await post(mode, exact, token)).status, 200);
      assert.equal((await post(mode, exact + " ")).status, 413);
    }
    assert.equal((await post("invalid", json)).status, 400);
    const wrapped = '{"mode":"merge","backup":' + exact + '}';
    const legacy = await importRoute.POST(new Request(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: wrapped,
    }));
    assert.equal(legacy.status, 200);
  });

  it("supports health, dashboard, CRUD, settings, backup export/import, and validation errors", async () => {
    const health = await healthRoute.GET();
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });

    const dash = await dashboardRoute.GET(jsonReq("http://localhost:3000/api/dashboard", "GET"));
    assert.equal(dash.status, 200);
    const dashBody = (await dash.json()) as { groups: { id: string }[] };
    assert.deepEqual(dashBody.groups, []);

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
      jsonReq(`http://localhost:3000/api/groups/${createdGroup.id}`, "DELETE", { appIds: [createdApp.id] }),
      { params: Promise.resolve({ id: createdGroup.id }) },
    );
    assert.equal(delGroupRes.status, 204);
  });
});
