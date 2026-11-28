import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { Attribute, Change, Client } from "ldapts";
import { z } from "zod";
import { callbackPath } from "./config";
import { getDb } from "./db/index";
import { ApiError } from "./http/api";
import {
  directoryBase,
  installation,
  invalidateInstallationCache,
  isLocalHostname,
  managed,
  serviceAccount,
} from "./installation";
import { hasIssuerDomain, httpsOrigin, writePassConfig } from "./public-url";

const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{0,62}$/, "用户名可使用小写字母、数字、点、横线或下划线")
  .refine((value) => value !== serviceAccount, "此用户名已保留");

export const usernameParam = username;
export const passwordResetInput = z.object({
  password: z.string().min(8, "密码至少需要 8 个字符").max(256),
});

export const accountInput = z.object({
  username,
  password: z.string().min(8, "密码至少需要 8 个字符").max(256),
  email: z.email().optional(),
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

export function assertSetupAccess(request: Request, token?: string) {
  if (!managed || installation()?.ready) throw new ApiError(409, "setup_closed", "初始化入口已关闭");
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host") || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new ApiError(403, "bad_origin", "请从初始化页面提交");
  }
  const configured = process.env.YPAGE_SETUP_TOKEN;
  if (configured) {
    const supplied = Buffer.from(token ?? "");
    const expected = Buffer.from(configured);
    if (expected.length === supplied.length && timingSafeEqual(expected, supplied)) return;
    throw new ApiError(403, "setup_token", "初始化口令不正确");
  }
  if (!isLocalHostname(new URL(origin).hostname)) {
    throw new ApiError(403, "setup_local", "请从服务器本机打开，或使用 SSH 端口转发访问 localhost");
  }
}

export function assertCanDeleteAccount(target: string, owner: string): void {
  const normalized = target.trim().toLowerCase();
  if (normalized === serviceAccount) {
    throw new ApiError(400, "reserved_account", "不能删除系统内部账号");
  }
  if (normalized === owner.trim().toLowerCase()) {
    throw new ApiError(400, "cannot_delete_owner", "不能删除初始化管理员账号");
  }
}

async function withDirectoryClient<T>(work: (client: Client, peopleDn: string) => Promise<T>): Promise<T> {
  const client = new Client({ url: "ldap://lldap:3890", timeout: 6000, connectTimeout: 3000 });
  const people = `ou=people,${directoryBase}`;
  try {
    await client.bind(`uid=${serviceAccount},${people}`, readFileSync("/run/directory/password", "utf8").trim());
    return await work(client, people);
  } finally {
    await client.unbind().catch(() => {});
  }
}

function firstString(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

// One portal process serves the Compose deployment. Persist unfinished LDAP adds so a retry
// after a process exit can finish setting the password without taking over an existing user.
const runtime = globalThis as typeof globalThis & { directoryOperations?: Set<string> };
const running = (runtime.directoryOperations ??= new Set<string>());

export async function listAccounts(owner: string): Promise<DirectoryUser[]> {
  try {
    return await withDirectoryClient(async (client, people) => {
      const { searchEntries } = await client.search(people, {
        scope: "one",
        filter: `(&(objectClass=person)(!(uid=${serviceAccount})))`,
        attributes: ["uid", "mail"],
      });
      const ownerLower = owner.toLowerCase();
      return searchEntries
        .map((entry) => {
          const uid = firstString(entry.uid).trim();
          const email = firstString(entry.mail).trim();
          return {
            username: uid,
            email,
            isOwner: uid.toLowerCase() === ownerLower,
          };
        })
        .filter((entry) => entry.username && entry.username.toLowerCase() !== serviceAccount)
        .sort((left, right) => {
          if (left.isOwner !== right.isOwner) return left.isOwner ? -1 : 1;
          return left.username.localeCompare(right.username);
        });
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(503, "directory_error", "无法读取用户目录，请确认 LLDAP 服务已就绪");
  }
}

export async function addAccount(input: z.infer<typeof accountInput>, issuer: string, first = false) {
  const db = getDb();
  const name = input.username;
  if (running.has(name)) throw new ApiError(409, "busy", "该账号正在创建");
  running.add(name);
  try {
    const registration = db.prepare("SELECT active FROM directory_registrations WHERE username = ?").get(name);
    if (registration?.active) {
      if (first) return;
      throw new ApiError(409, "exists", "用户名已存在");
    }
    await withDirectoryClient(async (client, people) => {
      const { searchEntries } = await client.search(people, {
        scope: "one",
        filter: `(uid=${name})`,
        attributes: ["uid"],
      });
      if (!registration && searchEntries.length) throw new ApiError(409, "exists", "用户名已存在");
      db.prepare("INSERT OR IGNORE INTO directory_registrations (username) VALUES (?)").run(name);
      const dn = `uid=${name},${people}`;
      if (!searchEntries.length) {
        await client.add(dn, {
          cn: name,
          mail: input.email ?? `${name}@${new URL(issuer).hostname}`,
          objectClass: "inetOrgPerson",
        });
      }
      await client.modify(
        dn,
        new Change({ operation: "replace", modification: new Attribute({ type: "userPassword", values: [input.password] }) }),
      );
      db.prepare("UPDATE directory_registrations SET active = 1 WHERE username = ?").run(name);
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(503, "directory_error", "用户目录未完成写入，请确认邮箱未被占用后重试");
  } finally {
    running.delete(name);
  }
}

export async function resetAccountPassword(target: string, password: string): Promise<string> {
  const name = usernameParam.parse(target);
  try {
    await withDirectoryClient(async (client, people) => {
      const { searchEntries } = await client.search(people, {
        scope: "one",
        filter: `(uid=${name})`,
        attributes: ["uid"],
      });
      if (!searchEntries.length) throw new ApiError(404, "not_found", "用户不存在");
      const dn = `uid=${name},${people}`;
      await client.modify(
        dn,
        new Change({ operation: "replace", modification: new Attribute({ type: "userPassword", values: [password] }) }),
      );
      getDb().prepare("UPDATE directory_registrations SET active = 1 WHERE username = ?").run(name);
    });
    return name;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(503, "directory_error", "重置密码失败，请稍后重试");
  }
}

export async function deleteAccount(target: string, owner: string): Promise<void> {
  const name = usernameParam.parse(target);
  assertCanDeleteAccount(name, owner);
  try {
    await withDirectoryClient(async (client, people) => {
      const { searchEntries } = await client.search(people, {
        scope: "one",
        filter: `(uid=${name})`,
        attributes: ["uid"],
      });
      if (!searchEntries.length) throw new ApiError(404, "not_found", "用户不存在");
      await client.del(`uid=${name},${people}`);
      getDb().prepare("DELETE FROM directory_registrations WHERE username = ?").run(name);
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(503, "directory_error", "删除用户失败，请稍后重试");
  }
}

export async function initialize(input: z.infer<typeof setupInput>) {
  const db = getDb();
  db.prepare("INSERT OR IGNORE INTO installation (id, site, issuer, owner, clientSecret, sessionSecret) VALUES (1, ?, ?, ?, ?, ?)")
    .run(input.site, input.issuer, input.username, randomBytes(32).toString("hex"), randomBytes(32).toString("hex"));
  const saved = installation()!;
  if (saved.ready || saved.site !== input.site || saved.issuer !== input.issuer || saved.owner !== input.username) {
    throw new ApiError(409, "setup_conflict", "已有初始化记录，请使用首次提交的地址和管理员账号");
  }
  await addAccount(input, saved.issuer, true);
  const config = {
    appUrl: saved.issuer,
    labelProvider: "none",
    analytics: { enabled: false },
    ui: { title: "YPAGE PASS" },
    auth: { secureCookie: saved.issuer.startsWith("https:"), subdomainsEnabled: false },
    ldap: {
      address: "ldap://lldap:3890",
      baseDn: directoryBase,
      bindDn: `uid=${serviceAccount},ou=people,${directoryBase}`,
      bindPasswordFile: "/run/directory/password",
      searchFilter: `(&(uid=%s)(!(uid=${serviceAccount})))`,
    },
    oidc: {
      clients: {
        ypage: {
          name: "YPAGE",
          clientId: "ypage",
          clientSecret: saved.clientSecret,
          trustedRedirectUris: [saved.site + callbackPath],
        },
      },
    },
  };
  writePassConfig(JSON.stringify(config, null, 2));
  db.prepare("UPDATE installation SET ready = 1 WHERE id = 1").run();
  invalidateInstallationCache();
}
