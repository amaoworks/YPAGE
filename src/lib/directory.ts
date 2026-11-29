import { randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { getDb, transaction } from "./db/index";
import { ApiError } from "./http/api";
import { installation, invalidateInstallationCache, isLocalHostname, managed } from "./installation";
import { hasIssuerDomain, httpsOrigin } from "./public-url";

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
  .extend({ site: httpsOrigin, issuer: httpsOrigin.optional(), token: z.string().optional() })
  .superRefine(({ issuer, site }, ctx) => {
    if (!hasIssuerDomain(issuer ?? site)) {
      ctx.addIssue({ code: "custom", path: [issuer ? "issuer" : "site"], message: "认证地址需要使用 HTTPS 域名" });
    }
  })
  .transform((input) => ({ ...input, issuer: input.issuer ?? input.site }));

export type DirectoryUser = {
  username: string;
  email: string;
  isOwner: boolean;
};

type User = { id: string; username: string; email: string | null; groups: string; password_hash: string };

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

export async function authenticate(username: string, password: string) {
  const db = getDb();
  const user = db.prepare("SELECT * FROM users WHERE username = ? AND disabled = 0").get(username) as User | undefined;
  const [, salt, hash] = user?.password_hash.split(":") ?? [];
  const actual = await derive(password, salt ? Buffer.from(salt, "hex") : dummySalt, 64, scryptOptions);
  const valid = timingSafeEqual(actual, hash ? Buffer.from(hash, "hex") : dummyHash);
  if (valid && user && findUser(user.id)?.password_hash === user.password_hash) return user.id;
}

export function assertSetupAccess(request: Request, token?: string) {
  if (!managed || installation()?.ready) throw new ApiError(409, "setup_closed", "初始化入口已关闭");
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!origin || !["http:", "https:"].includes(origin.protocol) || origin.host !== request.headers.get("host") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    throw new ApiError(403, "bad_origin", "请从初始化页面提交");
  }
  const configured = process.env.YPAGE_SETUP_TOKEN;
  if (configured) {
    const supplied = Buffer.from(token ?? "");
    const expected = Buffer.from(configured);
    if (expected.length === supplied.length && timingSafeEqual(expected, supplied)) return;
    throw new ApiError(403, "setup_token", "初始化口令不正确");
  }
  if (!isLocalHostname(origin.hostname)) {
    throw new ApiError(403, "setup_local", "请从服务器本机打开，或使用 SSH 端口转发访问 localhost");
  }
}

export function listAccounts(owner: string): DirectoryUser[] {
  const rows = getDb().prepare("SELECT username, email FROM users ORDER BY username <> ?, username")
    .all(owner) as Pick<User, "username" | "email">[];
  return rows.map(({ username, email }) => ({ username, email: email ?? "", isOwner: username === owner }));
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
