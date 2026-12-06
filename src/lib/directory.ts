import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { getDb, transaction } from "./db/index";
import { ApiError } from "./http/api";
import { installation, invalidateInstallationCache, managed } from "./installation";
import type { Directory, DirectoryGroup, DirectoryUser } from "./portal-types";
import { httpsOrigin } from "./public-url";

export const usernameParam = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{0,62}$/, "用户名可使用小写字母、数字、点、横线或下划线");

export const passwordResetInput = z.object({
  password: z.string().min(8, "密码至少需要 8 个字符").max(256),
});

export const accountInput = passwordResetInput.extend({
  username: usernameParam,
  email: z.email().max(254).optional(),
});

export const setupInput = accountInput
  .extend({ site: httpsOrigin, issuer: httpsOrigin.optional() })
  .transform((input) => ({ ...input, issuer: input.issuer ?? input.site }));

export const groupInput = z.strictObject({ name: z.string().trim().min(1).max(120) });
export const accountGroupsInput = z.strictObject({ groupIds: z.array(z.uuid()) });

type User = { id: string; username: string; email: string | null; password_hash: string };

const derive = promisify(scrypt) as (
  password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;
const scryptOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyHash = randomBytes(64);

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64, scryptOptions);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function findUser(id: string): User | undefined {
  return getDb().prepare("SELECT * FROM users WHERE id = ? AND disabled = 0").get(id) as User | undefined;
}

export function accountGroups(id: string): string[] {
  const groups = getDb().prepare(`
    SELECT g.name FROM directory_group_members AS m
    JOIN directory_groups AS g ON g.id = m.group_id WHERE m.user_id = ? ORDER BY g.name
  `).all(id) as Pick<DirectoryGroup, "name">[];
  return groups.map(({ name }) => name);
}

export async function authenticate(username: string, password: string) {
  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE username = ? AND disabled = 0").get(username) as User | undefined;
  const [, salt, hash] = user?.password_hash.split(":") ?? [];
  const actual = await derive(password, salt ? Buffer.from(salt, "hex") : dummySalt, 64, scryptOptions);
  const valid = timingSafeEqual(actual, hash ? Buffer.from(hash, "hex") : dummyHash);
  if (valid && user && findUser(user.id)?.password_hash === user.password_hash) return user.id;
}

export function assertSetupAccess() {
  if (!managed || installation()?.ready) throw new ApiError(409, "setup_closed", "初始化入口已关闭");
}

export function getDirectory(owner: string): Directory {
  const db = getDb();
  return transaction(db, () => {
    const groups = db.prepare("SELECT id, name FROM directory_groups ORDER BY name").all() as DirectoryGroup[];
    const rows = db.prepare(`
      SELECT username, email, (
        SELECT json_group_array(group_id) FROM directory_group_members WHERE user_id = users.id
      ) AS groupIds FROM users ORDER BY username <> ?, username
    `).all(owner) as (Pick<User, "username" | "email"> & { groupIds: string })[];
    const users = rows.map(({ username, email, groupIds }): DirectoryUser => ({
      username, email: email ?? "", isOwner: username === owner, groupIds: JSON.parse(groupIds),
    }));
    return { users, groups };
  }, false);
}

export function createDirectoryGroup(name: string): DirectoryGroup {
  const id = randomUUID();
  const result = getDb().prepare("INSERT INTO directory_groups (id, name) VALUES (?, ?) ON CONFLICT (name) DO NOTHING")
    .run(id, name);
  if (!result.changes) throw new ApiError(409, "exists", "用户组名称已存在");
  return { id, name };
}

export function renameDirectoryGroup(id: string, name: string): DirectoryGroup {
  const db = getDb();
  return transaction(db, () => {
    if (db.prepare("SELECT 1 FROM directory_groups WHERE name = ? AND id <> ?").get(name, id)) {
      throw new ApiError(409, "exists", "用户组名称已存在");
    }
    if (!db.prepare("UPDATE directory_groups SET name = ? WHERE id = ?").run(name, id).changes) {
      throw new ApiError(404, "not_found", "用户组不存在");
    }
    return { id, name };
  });
}

export function deleteDirectoryGroup(id: string): void {
  if (!getDb().prepare("DELETE FROM directory_groups WHERE id = ?").run(id).changes) {
    throw new ApiError(404, "not_found", "用户组不存在");
  }
}

export function setAccountGroups(username: string, groupIds: string[]): void {
  const db = getDb();
  transaction(db, () => {
    const user = db.prepare("SELECT id FROM users WHERE username = ?").get(username) as Pick<User, "id"> | undefined;
    if (!user) throw new ApiError(404, "not_found", "用户不存在");
    db.prepare("DELETE FROM directory_group_members WHERE user_id = ?").run(user.id);
    const insert = db.prepare(`
      INSERT INTO directory_group_members (user_id, group_id)
      SELECT ?, id FROM directory_groups WHERE id = ?
    `);
    for (const groupId of new Set(groupIds)) {
      if (!insert.run(user.id, groupId).changes) throw new ApiError(400, "invalid_group", "所选用户组不存在，请刷新后重试");
    }
  });
}

function insertUser(input: z.infer<typeof accountInput>, passwordHash: string) {
  const result = getDb().prepare(`
    INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (username) DO NOTHING
  `).run(randomUUID(), input.username, input.email ?? null, passwordHash, new Date().toISOString());
  if (!result.changes) throw new ApiError(409, "exists", "用户名已存在");
}

export async function addAccount(input: z.infer<typeof accountInput>) {
  insertUser(input, await hashPassword(input.password));
}

function revokeAccount(id: string) {
  getDb().prepare(`
    DELETE FROM oidc_payloads WHERE account_id = ? OR grant_id IN
      (SELECT id FROM oidc_payloads WHERE type = 'Grant' AND account_id = ?)
  `).run(id, id);
}

export async function resetAccountPassword(target: string, password: string): Promise<string> {
  const name = usernameParam.parse(target);
  const db = getDb();
  const user = db.prepare("SELECT id FROM users WHERE username = ?").get(name) as Pick<User, "id"> | undefined;
  if (!user) throw new ApiError(404, "not_found", "用户不存在");
  const passwordHash = await hashPassword(password);
  transaction(db, () => {
    if (!db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, user.id).changes) {
      throw new ApiError(404, "not_found", "用户不存在");
    }
    revokeAccount(user.id);
  });
  return name;
}

export function deleteAccount(target: string, owner: string): void {
  const name = usernameParam.parse(target);
  if (name === owner) throw new ApiError(400, "cannot_delete_owner", "不能删除初始化管理员账号");
  const db = getDb();
  transaction(db, () => {
    const user = db.prepare("DELETE FROM users WHERE username = ? RETURNING id").get(name) as Pick<User, "id"> | undefined;
    if (!user) throw new ApiError(404, "not_found", "用户不存在");
    revokeAccount(user.id);
  });
}

export async function initialize(input: z.infer<typeof setupInput>) {
  const passwordHash = await hashPassword(input.password);
  const db = getDb();
  transaction(db, () => {
    if (installation()?.ready) throw new ApiError(409, "setup_closed", "初始化入口已关闭");
    insertUser(input, passwordHash);
    db.prepare("INSERT INTO installation (id, site, issuer, owner, clientSecret, sessionSecret) VALUES (1, ?, ?, ?, ?, ?)")
      .run(input.site, input.issuer, input.username, randomBytes(32).toString("hex"), randomBytes(32).toString("hex"));
  });
  invalidateInstallationCache();
}
