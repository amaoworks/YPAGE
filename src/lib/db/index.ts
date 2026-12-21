import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { defaultSettings } from "./schema";

const schema = `
  CREATE TABLE groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    icon TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE apps (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    url TEXT NOT NULL,
    icon_type TEXT NOT NULL CHECK (icon_type IN ('favicon', 'lucide', 'image', 'emoji')),
    icon_value TEXT NOT NULL,
    sso_enabled INTEGER NOT NULL CHECK (sso_enabled IN (0, 1)),
    health_check_enabled INTEGER NOT NULL CHECK (health_check_enabled IN (0, 1)),
    health_check_url TEXT,
    open_in_new_tab INTEGER NOT NULL CHECK (open_in_new_tab IN (0, 1)),
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE INDEX apps_by_group_and_order ON apps (group_id, sort_order);
  CREATE INDEX groups_by_order ON groups (sort_order);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE installation (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    site TEXT NOT NULL,
    issuer TEXT NOT NULL,
    owner TEXT NOT NULL,
    clientSecret TEXT NOT NULL,
    sessionSecret TEXT NOT NULL,
    ready INTEGER NOT NULL DEFAULT 1 CHECK (ready = 1)
  ) STRICT;

  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    email TEXT,
    password_hash TEXT NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE oidc_clients (
    client_id TEXT PRIMARY KEY,
    client_secret TEXT NOT NULL,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    post_logout_redirect_uris TEXT NOT NULL,
    token_endpoint_auth_method TEXT NOT NULL,
    skip_consent INTEGER NOT NULL CHECK (skip_consent IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE oidc_payloads (
    type TEXT NOT NULL,
    id TEXT NOT NULL,
    payload TEXT NOT NULL,
    grant_id TEXT,
    uid TEXT,
    user_code TEXT,
    client_id TEXT,
    account_id TEXT,
    portal_sid TEXT,
    expires_at INTEGER,
    consumed_at INTEGER,
    PRIMARY KEY (type, id)
  ) STRICT;

  CREATE INDEX oidc_payload_grant ON oidc_payloads (grant_id);
  CREATE INDEX oidc_payload_uid ON oidc_payloads (type, uid);
  CREATE INDEX oidc_payload_user_code ON oidc_payloads (type, user_code);
  CREATE INDEX oidc_payload_client ON oidc_payloads (client_id);
  CREATE INDEX oidc_payload_account ON oidc_payloads (account_id);
  CREATE INDEX oidc_payload_portal_sid ON oidc_payloads (portal_sid) WHERE portal_sid IS NOT NULL;
  CREATE INDEX oidc_payload_expiry ON oidc_payloads (expires_at) WHERE expires_at IS NOT NULL;

  CREATE TABLE oidc_keys (
    kid TEXT PRIMARY KEY,
    jwk TEXT NOT NULL,
    created_at TEXT NOT NULL,
    retired_at TEXT
  ) STRICT;
`;

const directoryGroupsSchema = `
  CREATE TABLE directory_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  ) STRICT;

  CREATE TABLE directory_group_members (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL REFERENCES directory_groups(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, group_id)
  ) STRICT;

  CREATE INDEX directory_group_members_by_group ON directory_group_members (group_id);
`;

const portalAccessSchema = `
  ALTER TABLE users ADD COLUMN can_edit_catalog INTEGER NOT NULL DEFAULT 0 CHECK (can_edit_catalog IN (0, 1));
  UPDATE users SET can_edit_catalog = 1;

  ALTER TABLE apps ADD COLUMN allowed_group_ids TEXT;
  ALTER TABLE apps ADD COLUMN oidc_client_id TEXT REFERENCES oidc_clients(client_id) ON DELETE SET NULL;
  CREATE UNIQUE INDEX apps_by_oidc_client ON apps (oidc_client_id) WHERE oidc_client_id IS NOT NULL;

  ALTER TABLE oidc_clients ADD COLUMN allowed_group_ids TEXT;
  ALTER TABLE oidc_clients ADD COLUMN verified_at TEXT;

  CREATE TABLE portal_preferences (
    subject TEXT PRIMARY KEY,
    pinned_ids TEXT NOT NULL,
    default_group_id TEXT
  ) STRICT;
`;

function migrateDirectoryGroups(db: DatabaseSync): void {
  db.exec(directoryGroupsSchema);
  const names = db.prepare(`
    SELECT DISTINCT member.value AS name
    FROM users, json_each(users.groups) AS member WHERE member.type = 'text'
  `).all() as { name: string }[];
  const insert = db.prepare("INSERT INTO directory_groups (id, name) VALUES (?, ?)");
  for (const { name } of names) insert.run(randomUUID(), name);
  db.exec(`
    INSERT INTO directory_group_members (user_id, group_id)
    SELECT DISTINCT users.id, directory_groups.id
    FROM users JOIN json_each(users.groups) AS member ON member.type = 'text'
    JOIN directory_groups ON directory_groups.name = member.value;
    ALTER TABLE users DROP COLUMN groups;
  `);
}

function seed(db: DatabaseSync): void {
  const addSetting = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  for (const [key, value] of Object.entries(defaultSettings)) {
    addSetting.run(key, JSON.stringify(value));
  }
}

const connection = globalThis as typeof globalThis & { ypageDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  if (connection.ypageDb) return connection.ypageDb;
  const path = process.env.YPAGE_DB_PATH || resolve("data", "ypage.db");
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    transaction(db, () => {
      const version = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
      if (version === 0) {
        db.exec(schema);
        db.exec(directoryGroupsSchema);
        seed(db);
      } else if (version === 4) {
        migrateDirectoryGroups(db);
      } else if (version < 5 || version > 8) {
        throw new Error("Unsupported SQLite user_version. Use an empty database or version 4–8.");
      }
      if (version < 6) {
        db.exec(portalAccessSchema);
      }
      if (version < 7) {
        db.exec(`
          ALTER TABLE apps ADD COLUMN aliases TEXT NOT NULL DEFAULT '';
          CREATE TABLE catalog_version (generation INTEGER NOT NULL) STRICT;
          INSERT INTO catalog_version VALUES (0);
          CREATE TABLE catalog_creates (
            key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, record_id TEXT NOT NULL, expires INTEGER NOT NULL
          ) STRICT;
          CREATE INDEX catalog_creates_expiry ON catalog_creates (expires);
          PRAGMA user_version = 7;
        `);
      }
      if (version < 8) {
        db.exec("ALTER TABLE apps ADD COLUMN sso_login_url TEXT; PRAGMA user_version = 8;");
      }
    });
    connection.ypageDb = db;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function transaction<T>(db: DatabaseSync, work: () => T, write = true): T {
  db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
