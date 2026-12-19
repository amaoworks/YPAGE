import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { getDb } from "@/lib/db/index";
import { accountGroups, createDirectoryGroup, deleteDirectoryGroup, getDirectory, renameDirectoryGroup, setAccountGroups } from "@/lib/directory";

test("upgrades existing groups and keeps claims in sync with directory changes", () => {
  const folder = mkdtempSync(join(tmpdir(), "ypage-directory-"));
  process.env.YPAGE_DB_PATH = join(folder, "v4.db");
  const userId = randomUUID();
  try {
    const old = new DatabaseSync(process.env.YPAGE_DB_PATH);
    try {
      old.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, email TEXT,
          password_hash TEXT NOT NULL, groups TEXT NOT NULL DEFAULT '[]',
          disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
        ) STRICT;
        CREATE TABLE oidc_clients (client_id TEXT PRIMARY KEY) STRICT;
        CREATE TABLE apps (id TEXT PRIMARY KEY) STRICT;
        PRAGMA user_version = 4;
      `);
      old.prepare("INSERT INTO users (id, username, password_hash, groups, created_at) VALUES (?, ?, '', ?, '')")
        .run(userId, "owner", JSON.stringify(["legacy", "legacy"]));
    } finally {
      old.close();
    }

    const db = getDb();
    try {
      assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 7);
      const directory = getDirectory("owner");
      assert.equal(directory.groups.length, 1);
      const [legacy] = directory.groups;
      assert.deepEqual(directory.users[0].groupIds, [legacy.id]);
      assert.equal(db.prepare("SELECT can_edit_catalog FROM users WHERE id = ?").get(userId)?.can_edit_catalog, 1);
      assert.deepEqual(accountGroups(userId), ["legacy"]);

      const editors = createDirectoryGroup("editors");
      setAccountGroups("owner", [legacy.id, editors.id, editors.id]);
      assert.deepEqual(accountGroups(userId), ["editors", "legacy"]);
      assert.throws(() => setAccountGroups("owner", [randomUUID()]), { code: "invalid_group" });
      assert.deepEqual(accountGroups(userId), ["editors", "legacy"]);

      renameDirectoryGroup(editors.id, "publishers");
      deleteDirectoryGroup(legacy.id);
      assert.deepEqual(accountGroups(userId), ["publishers"]);
      setAccountGroups("owner", []);
      assert.deepEqual(accountGroups(userId), []);
    } finally {
      db.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
