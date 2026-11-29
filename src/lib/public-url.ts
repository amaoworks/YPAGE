import { isIP } from "node:net";
import { z } from "zod";
import { getDb, transaction } from "./db/index";
import { installation, invalidateInstallationCache, managed } from "./installation";

export const httpsOrigin = z.string().transform((value, ctx) => {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.href !== url.origin + "/") {
    ctx.addIssue({ code: "custom", message: "请填写 HTTPS 站点地址" });
    return z.NEVER;
  }
  return url.origin;
});

export function hasIssuerDomain(origin: string) {
  const host = new URL(origin).hostname;
  return host.includes(".") && !isIP(host);
}

export function configuredPublicUrl() {
  const value = process.env.YPAGE_PUBLIC_URL?.trim();
  if (!managed || !value) return undefined;
  const parsed = httpsOrigin.safeParse(value);
  if (!parsed.success || !hasIssuerDomain(parsed.data)) {
    throw new Error("YPAGE_PUBLIC_URL must be an HTTPS origin with a domain name");
  }
  return parsed.data;
}

export function applyConfiguredPublicUrl() {
  const target = configuredPublicUrl();
  if (!target) return;
  const setup = installation();
  if (!setup?.ready || (setup.site === target && setup.issuer === target)) return;

  const db = getDb();
  transaction(db, () => {
    db.prepare("UPDATE installation SET site = ?, issuer = ? WHERE id = 1").run(target, target);
    db.exec("DELETE FROM oidc_payloads");
  });
  invalidateInstallationCache();
}
