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

export function installation(): Installation | undefined {
  if (!managed) return undefined;
  return getDb().prepare("SELECT site, issuer, owner, clientSecret, sessionSecret, ready FROM installation WHERE id = 1").get() as Installation | undefined;
}

export function isDirectoryOwner(user: { username?: string } | null) {
  const setup = installation();
  return Boolean(setup?.ready && user?.username && user.username.toLowerCase() === setup.owner);
}

export function isLocalHostname(host: string) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(host) || host.endsWith(".localhost");
}
