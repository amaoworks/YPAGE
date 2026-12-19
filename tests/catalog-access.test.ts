import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

process.env.YPAGE_MANAGED = "true";
process.env.YPAGE_DB_PATH = ":memory:";

const { catalogSubject, portalAccess } = await import("@/lib/catalog-access");
const { getDb } = await import("@/lib/db/index");
const { backupSchema, newApp, newGroup } = await import("@/lib/db/schema");
const { createApp, createGroup, deleteApp, deleteGroup, exportBackup, importBackup, previewBackup, reorderApps, updateApp } =
  await import("@/lib/db/store");
const { accountInput, addAccount, createDirectoryGroup, deleteDirectoryGroup, initialize, setAccountGroups, setCatalogRole, setupInput } =
  await import("@/lib/directory");
const { clientAllowsAccount, listClients } = await import("@/lib/oidc/clients");
const { loadPortal } = await import("@/lib/portal");
const { updatePreferences } = await import("@/lib/preferences");

test("catalog roles, app assignments, and account preferences stay independent", async () => {
  await initialize(setupInput.parse({ site: "https://home.example.org", username: "owner", password: "test-password" }));
  await addAccount(accountInput.parse({ username: "member", password: "test-password" }));
  const user = (username: string) => ({
    username, name: username,
    sub: String(getDb().prepare("SELECT id FROM users WHERE username = ?").get(username)?.id),
  });
  const owner = user("owner");
  const member = user("member");
  const editors = createDirectoryGroup("Editors");
  const group = createGroup(newGroup.parse({ name: "Tools" }));
  const open = createApp(newApp.parse({ groupId: group.id, name: "Open", url: "https://open.example.org" }));
  const clientInput = { name: "Private", redirectUris: ["https://private.example.org/callback"] };
  const restricted = createApp(newApp.parse({
    groupId: group.id, name: "Private", url: "https://private.example.org",
    allowedGroupIds: [editors.id], newOidcClient: clientInput,
  }));
  const clientId = restricted.oidcClientId!;
  assert.equal(clientAllowsAccount(clientId, owner.sub), true);
  assert.equal(clientAllowsAccount(clientId, member.sub), false);
  assert.equal(portalAccess(member).canEditCatalog, false);
  assert.equal(loadPortal(member).connectionOptions, null);
  assert.equal(Object.getPrototypeOf(loadPortal(owner).connectionOptions!.groups[0]), Object.prototype);
  assert.deepEqual(loadPortal(member).groups[0].apps.map(({ id }) => id), [open.id]);

  setCatalogRole(member.username, owner.username, true);
  assert.equal(portalAccess(member).canEditCatalog, true);
  assert.equal(portalAccess(member).canManageSite, false);
  const subject = catalogSubject(member);
  assert.throws(() => updateApp(restricted.id, { name: "Edited" }, subject), { status: 404 });
  assert.throws(() => deleteApp(restricted.id, subject), { status: 404 });
  assert.throws(() => deleteGroup(group.id, false, subject), { status: 403 });
  assert.throws(() => reorderApps([{ id: open.id, beforeId: restricted.id }], subject), { status: 404 });
  assert.throws(() => updateApp(open.id, { oidcClientId: clientId }), { code: "client_already_linked" });
  const before = listClients().length;
  assert.throws(() => createApp(newApp.parse({
    groupId: group.id, name: "Rejected", url: "https://other.example.org",
    allowedGroupIds: [randomUUID()], newOidcClient: clientInput,
  })), { code: "invalid_group" });
  assert.equal(listClients().length, before);

  assert.throws(() => updatePreferences(member, { appId: restricted.id, pinned: true }), { status: 404 });
  updatePreferences(member, { importPinnedIds: [restricted.id, open.id, open.id] });
  updatePreferences(member, { defaultGroupId: group.id });
  assert.deepEqual(loadPortal(member).preferences, { pinnedIds: [open.id], defaultGroupId: group.id });
  assert.deepEqual(loadPortal(owner).preferences, { pinnedIds: [], defaultGroupId: null });

  setAccountGroups(member.username, [editors.id]);
  assert.equal(clientAllowsAccount(clientId, member.sub), true);
  updatePreferences(member, { appId: restricted.id, pinned: true });
  assert.deepEqual(loadPortal(member).preferences.pinnedIds, [open.id, restricted.id]);
  setAccountGroups(member.username, []);
  assert.deepEqual(loadPortal(member).preferences.pinnedIds, [open.id]);

  const backup = exportBackup();
  const legacy = backupSchema.parse({
    ...backup,
    apps: backup.apps.map(({ oidcClientId: _id, allowedGroupIds: _groups, ...app }) => app),
  });
  importBackup("replace", legacy, { token: previewBackup("replace", legacy).token });
  assert.equal(loadPortal(owner).groups[0].apps[1].oidcClientId, clientId);
  assert.equal(clientAllowsAccount(clientId, member.sub), false);
  assert.deepEqual(loadPortal(member).preferences, { pinnedIds: [open.id], defaultGroupId: group.id });

  updateApp(restricted.id, { oidcClientId: null });
  assert.equal(clientAllowsAccount(clientId, member.sub), false);
  deleteDirectoryGroup(editors.id);
  assert.deepEqual(loadPortal(owner).groups[0].apps[1].allowedGroupIds, []);
  assert.equal(clientAllowsAccount(clientId, member.sub), false);
  setCatalogRole(member.username, owner.username, false);
  assert.equal(portalAccess(member).canEditCatalog, false);
});
