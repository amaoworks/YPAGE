import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

process.env.YPAGE_DB_PATH = ":memory:";
process.env.DEV_AUTH_BYPASS = "true";

const { newGroup, newApp } = await import("@/lib/db/schema");
const store = await import("@/lib/db/store");
const { listClientOptions } = await import("@/lib/oidc/clients");
const { GET } = await import("@/app/api/backup/export/route");
const { POST } = await import("@/app/api/backup/import/route");
const url = "https://localhost/api/backup/import";
const group = store.createGroup(newGroup.parse({ name: "Tools" }));
const input = newApp.parse({ name: "Demo", url: "https://app.example.org", groupId: group.id });

test("merge protects settings, existing bindings and detached client ACLs; replace requires a fresh preview and consent", () => {
  const app = store.createApp({ ...input, newOidcClient: {
    name: "Demo", redirectUris: [input.url], postLogoutRedirectUris: [], skipConsent: false,
    tokenEndpointAuthMethod: "client_secret_post",
  } });
  const snapshot = store.exportBackup();
  store.updateApp(app.id, { allowedGroupIds: [] });
  store.updateSettings({ siteTitle: "Updated" });
  store.importBackup("merge", snapshot);
  assert.equal(store.getSettings().siteTitle, "Updated");
  assert.deepEqual(store.listApps()[0].allowedGroupIds, []);
  assert.deepEqual(listClientOptions()[0].allowedGroupIds, []);
  const preview = store.previewBackup("replace", snapshot);
  assert.equal(preview.widened.length, 2);
  assert.throws(() => store.importBackup("replace", snapshot, preview), { code: "access_confirmation" });
  store.deleteApp(app.id);
  assert.throws(() => store.importBackup("replace", snapshot, { ...preview, allowWiderAccess: true }), { code: "preview_changed" });
  store.importBackup("merge", snapshot);
  assert.deepEqual(store.listApps()[0].allowedGroupIds, []);
  assert.deepEqual(listClientOptions()[0].allowedGroupIds, []);
  const token = store.previewBackup("replace", snapshot).token;
  store.importBackup("replace", snapshot, { token, allowWiderAccess: true });
  assert.equal(listClientOptions()[0].allowedGroupIds, null);
  store.deleteApp(app.id);
  const onlyAdmin = { ...snapshot, apps: [{ ...snapshot.apps[0], allowedGroupIds: [] }] };
  store.importBackup("merge", onlyAdmin);
  assert.deepEqual(store.listApps()[0].allowedGroupIds, []);
  assert.equal(store.listApps()[0].oidcClientId, null);
  store.updateApp(app.id, { oidcClientId: app.oidcClientId });
  const duplicate = { ...snapshot.apps[0], id: randomUUID(), allowedGroupIds: [randomUUID()] };
  const other = { ...snapshot, apps: [duplicate] };
  assert.equal(store.previewBackup("merge", other).warnings.length, 2);
  store.importBackup("merge", other);
  assert.equal(store.listApps().find((a) => a.id === duplicate.id)?.oidcClientId, null);
  duplicate.oidcClientId = "app_" + "b".repeat(24);
  assert.equal(store.previewBackup("replace", other).warnings.length, 2);
});

test("retrying creates is idempotent, stale timers and equal-size member replacements fail safely", () => {
  const request = { key: randomUUID(), subject: "test" };
  const fields = newGroup.parse({ name: "Group" });
  const { id } = store.createGroup(fields, request);
  assert.equal(store.createGroup(fields, request).id, id);
  assert.throws(() => store.createGroup({ ...fields, name: "Other" }, request), { status: 409 });
  const first = store.createApp({ ...input, groupId: id }, request);
  assert.equal(store.createApp({ ...input, groupId: id }, request).id, first.id);
  store.deleteApp(first.id);
  const second = store.createApp({ ...input, groupId: id });
  assert.throws(() => store.deleteGroup(id, false, undefined, [first.id]), { code: "members_changed" });
  const { generation } = store.readDashboard();
  store.importBackup("merge", store.exportBackup());
  assert.throws(() => store.deleteApp(second.id, undefined, generation), { code: "catalog_restored" });
  assert.throws(() => store.deleteGroup(id, false, undefined, [second.id], generation), { code: "catalog_restored" });
  assert.equal(store.listApps(id).length, 1);
});

test("download is directly importable and oversized UTF-8 snapshots are refused", async () => {
  const download = await GET(new Request(url));
  assert.equal(download.status, 200);
  const upload = await POST(new Request(url + "?mode=merge", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: await download.text(),
  }));
  assert.equal(upload.status, 200);
  const snapshot = store.exportBackup();
  const app = snapshot.apps.at(-1)!;
  store.importBackup("merge", {
    ...snapshot, apps: Array.from({ length: 2900 }, () => ({
      ...app, id: randomUUID(), oidcClientId: null, description: "中".repeat(500),
    })),
  });
  const oversized = await GET(new Request(url));
  assert.equal(oversized.status, 413);
  assert.match((await oversized.json()).error.message, /SQLite/);
});
