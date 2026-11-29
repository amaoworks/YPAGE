import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { parseDocument } from "yaml";
import { z } from "zod";
import { callbackPath } from "./config";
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

const passConfigPath = "/app/pass-config/tinyauth.yaml";

export function writePassConfig(contents: string, path = passConfigPath) {
  const temp = path + "." + randomUUID();
  writeFileSync(temp, contents, { mode: 0o600 });
  renameSync(temp, path);
}

export function renameLegacyPassTitle(path = passConfigPath) {
  try {
    const config = parseDocument(readFileSync(/*turbopackIgnore: true*/ path, "utf8"));
    if (config.errors.length || config.getIn(["ui", "title"]) !== "YPAGE PASS") return;
    config.setIn(["ui", "title"], "YPASS");
    writePassConfig(config.toString(), path);
  } catch {
    // Local development has no Tinyauth config to rename.
  }
}

export function migratePublicUrl(path = passConfigPath) {
  const target = configuredPublicUrl();
  if (!target) return;
  const setup = installation();
  if (!setup || (setup.site === target && setup.issuer === target)) return;

  const db = getDb();
  transaction(db, () => {
    if (setup.ready) {
      const config = parseDocument(readFileSync(/*turbopackIgnore: true*/ path, "utf8"));
      const redirectPath = ["oidc", "clients", "ypage", "trustedRedirectUris"];
      if (config.errors.length) throw new Error("Cannot parse the Tinyauth configuration");
      const callbacks: unknown = config.toJS()?.oidc?.clients?.ypage?.trustedRedirectUris;
      if (!Array.isArray(callbacks) || callbacks.some((url) => typeof url !== "string")) {
        throw new Error("Cannot update the YPAGE callback in the Tinyauth configuration");
      }
      const nextCallback = target + callbackPath;
      const preservedCallbacks = callbacks.filter((url) => url !== setup.site + callbackPath && url !== nextCallback);
      config.set("appUrl", target);
      config.setIn(redirectPath, [nextCallback, ...preservedCallbacks]);
      writePassConfig(config.toString(), path);
    }
    db.prepare("UPDATE installation SET site = ?, issuer = ? WHERE id = 1").run(target, target);
  });
  invalidateInstallationCache();
}
