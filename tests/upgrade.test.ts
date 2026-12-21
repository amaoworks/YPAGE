import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

process.env.YPAGE_MANAGED = "true";
const { getDb } = await import("@/lib/db/index");
const { createApp, createGroup, readDashboard } = await import("@/lib/db/store");
const { newApp, newGroup } = await import("@/lib/db/schema");
const directory = await import("@/lib/directory");
const { clientAllowsAccount, readClientSecret } = await import("@/lib/oidc/clients");
const { loadSigningKeys } = await import("@/lib/oidc/keys");

function close() {
  const runtime = globalThis as typeof globalThis & { ypageDb?: DatabaseSync };
  runtime.ypageDb?.close();
  delete runtime.ypageDb;
}

test("a stopped v6 data directory upgrades on a copy without losing users, ACLs, clients or signing keys", async () => {
  const root = mkdtempSync(join(tmpdir(), "ypage-drill-"));
  const original = join(root, "original");
  const restored = join(root, "restored");
  try {
    mkdirSync(original);
    process.env.YPAGE_DB_PATH = join(original, "ypage.db");
    const password = "test-password";
    await directory.initialize(directory.setupInput.parse({ site: "https://home.example.org", username: "owner", password }));
    await directory.addAccount(directory.accountInput.parse({ username: "member", password }));
    const group = directory.createDirectoryGroup("Team");
    directory.setAccountGroups("member", [group.id]);
    const section = createGroup(newGroup.parse({ name: "Tools" }));
    const app = createApp(newApp.parse({
      name: "Docs", groupId: section.id, url: "https://docs.example.org", allowedGroupIds: [group.id],
      newOidcClient: { name: "Docs", redirectUris: ["https://docs.example.org/callback"] },
    }));
    const clientId = app.oidcClientId!;
    const secret = readClientSecret(clientId);
    const keys = loadSigningKeys();
    // Construct a version 6 fixture by omitting only the new schema elements.
    getDb().exec(`
      DROP TABLE catalog_version;
      DROP TABLE catalog_creates;
      ALTER TABLE apps DROP COLUMN aliases;
      ALTER TABLE apps DROP COLUMN sso_login_url;
      PRAGMA user_version = 6;
    `);
    close();
    cpSync(original, restored, { recursive: true });
    process.env.YPAGE_DB_PATH = join(restored, "ypage.db");
    assert.equal(getDb().prepare("PRAGMA user_version").get()?.user_version, 8);
    assert.equal(getDb().prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    assert.ok(await directory.authenticate("owner", password));
    const member = await directory.authenticate("member", password);
    assert.ok(member);
    assert.deepEqual(directory.accountGroups(member), ["Team"]);
    assert.equal(clientAllowsAccount(clientId, member), true);
    const restoredApp = readDashboard(member).groups[0].apps[0];
    assert.equal(restoredApp.oidcClientId, clientId);
    assert.equal(restoredApp.ssoLoginUrl, null);
    assert.equal(readDashboard(member).generation, 0);
    assert.ok(readClientSecret(clientId) === secret);
    assert.ok(JSON.stringify(loadSigningKeys()) === JSON.stringify(keys));
    close();
    assert.equal(readDashboard(member).groups[0].apps[0].aliases, "");
    const previous = new DatabaseSync(join(original, "ypage.db"), { readOnly: true });
    assert.equal(previous.prepare("PRAGMA user_version").get()?.user_version, 6);
    previous.close();
  } finally {
    close();
    rmSync(root, { recursive: true, force: true });
  }
});
