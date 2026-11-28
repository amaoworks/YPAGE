import { getDb } from "./db/index";

export const managed = process.env.YPAGE_MANAGED === "true";
export const serviceAccount = "ypage-service";
export const directoryBase = "dc=ypage,dc=internal";

export type Installation = {
  site: string;
  issuer: string;
  owner: string;
  clientSecret: string;
  sessionSecret: string;
  ready: number;
};

type InstallationCache = {
  dbPath: string;
  value: Installation;
};

const runtime = globalThis as typeof globalThis & { ypageInstallationCache?: InstallationCache };

export function invalidateInstallationCache(): void {
  runtime.ypageInstallationCache = undefined;
}

export function installation(): Installation | undefined {
  if (!managed) return undefined;
  const dbPath = process.env.YPAGE_DB_PATH || "default";
  const cacheable = dbPath !== ":memory:";
  if (cacheable && runtime.ypageInstallationCache?.dbPath === dbPath) {
    return runtime.ypageInstallationCache.value;
  }
  const saved = getDb()
    .prepare("SELECT site, issuer, owner, clientSecret, sessionSecret, ready FROM installation WHERE id = 1")
    .get() as Installation | undefined;
  if (cacheable && saved?.ready) {
    runtime.ypageInstallationCache = { dbPath, value: saved };
  }
  return saved;
}

export function isDirectoryOwner(user: { username?: string } | null) {
  const setup = installation();
  return Boolean(setup?.ready && user?.username && user.username.toLowerCase() === setup.owner);
}

export function isLocalHostname(host: string) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(host) || host.endsWith(".localhost");
}
