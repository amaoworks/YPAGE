import type { Probe, PortalUser, PublicOidc } from "@/lib/portal-types";

export const slowProbeMs = 800;

export function displayName(user: PortalUser): string {
  return user.username || user.name || "USER";
}

export function appHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

export type ProbeTone = "online" | "degraded" | "offline" | "pending";

export function formatGroupIcon(icon: string): string {
  const trimmed = icon.trim();
  if (!trimmed || /^[a-z0-9_-]{3,}$/i.test(trimmed)) return "";
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segments = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)];
    if (segments.length > 2) return "";
    return trimmed;
  }
  return [...trimmed].length <= 4 ? trimmed : "";
}

export function probeTone(probe: Pick<Probe, "status" | "latencyMs"> | undefined): ProbeTone {
  if (!probe) return "pending";
  if (probe.status === "offline") return "offline";
  if (probe.status === "degraded" || probe.latencyMs >= slowProbeMs) return "degraded";
  return "online";
}

export function probeLabel(probe: Pick<Probe, "status" | "httpStatus" | "latencyMs"> | undefined): string {
  if (!probe) return "···";
  if (probe.status === "offline") return "OFF";
  if (probe.status === "degraded" && probe.httpStatus !== null) return `HTTP ${probe.httpStatus}`;
  return `${probe.latencyMs}ms`;
}

export function probeTitle(probe: Pick<Probe, "status" | "httpStatus" | "latencyMs" | "checkedAt"> | undefined): string {
  if (!probe) return "等待健康检查结果";
  const parsedTime = new Date(probe.checkedAt);
  const timeSuffix = Number.isNaN(parsedTime.getTime())
    ? ""
    : ` · ${parsedTime.toLocaleTimeString("zh-CN", { hour12: false })}`;
  if (probe.status === "offline") {
    return `服务不可达或超时 · ${probe.latencyMs}ms${timeSuffix}`;
  }
  if (probe.status === "degraded") {
    return `HTTP ${probe.httpStatus ?? "异常"}（非 2xx-3xx） · ${probe.latencyMs}ms${timeSuffix}`;
  }
  const slow = probe.latencyMs >= slowProbeMs ? "（高延迟）" : "";
  return `HTTP ${probe.httpStatus ?? 200} · ${probe.latencyMs}ms${slow}${timeSuffix}`;
}

export type ClientSnippet = {
  name?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
};

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function suggestClientId(name: string, url?: string): string {
  const fromName = slug(name);
  if (fromName) return fromName;
  if (url && isHttpUrl(url)) {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const fromHost = slug(host.split(".")[0] ?? "");
    if (fromHost) return fromHost;
  }
  return "my-app";
}

export function suggestCallbackUrl(appUrl: string): string {
  if (!isHttpUrl(appUrl)) return "";
  return `${new URL(appUrl).origin}/api/auth/callback`;
}

export function randomClientSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function clientConfigKey(clientId: string): string {
  const key = clientId.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (!key || /^[0-9]/.test(key)) return `app_${key || "client"}`.slice(0, 48);
  return key.slice(0, 48);
}

function envValue(value: string): string {
  if (value === "") return "";
  if (/^[A-Za-z0-9_./:@-]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "")}"`;
}

function yamlDoubleQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}

export function envTemplate(oidc: PublicOidc, client?: { clientId?: string; clientSecret?: string }): string {
  const issuer = oidc.issuer ?? "https://pass.example.com";
  const discovery = oidc.discoveryUrl ?? `${issuer}/.well-known/openid-configuration`;
  const clientId = client?.clientId?.trim() || "your-service-id";
  const secret = client?.clientSecret ?? "";
  const lines = [
    `OIDC_ISSUER=${envValue(issuer)}`,
    `OIDC_DISCOVERY=${envValue(discovery)}`,
    `OIDC_CLIENT_ID=${envValue(clientId)}`,
    `OIDC_CLIENT_SECRET=${envValue(secret)}`,
    `OIDC_SCOPES="${oidc.scope}"`,
  ];
  if (!oidc.issuer) lines.unshift("# 当前环境没有配置 OIDC_ISSUER，下面是占位模板");
  return lines.join("\n");
}

export function tinyauthClientTemplate(client?: ClientSnippet): string {
  const clientId = client?.clientId?.trim() || "your-service-id";
  const name = client?.name?.trim() || "我的新项目";
  const secret = client?.clientSecret === undefined ? "REPLACE_WITH_OPENSSL_RAND_HEX_24" : client.clientSecret.trim();
  const redirect = client?.redirectUri === undefined ? "https://app.example.com/api/auth/callback" : client.redirectUri.trim();
  const key = client ? clientConfigKey(clientId) : "my_app";
  return [
    "oidc:",
    "  clients:",
    `    ${key}:`,
    `      name: ${yamlDoubleQuote(name)}`,
    `      clientId: ${yamlDoubleQuote(clientId)}`,
    `      clientSecret: ${yamlDoubleQuote(secret)}`,
    "      trustedRedirectUris:",
    `        - ${yamlDoubleQuote(redirect)}`,
  ].join("\n");
}

export function toIconName(value: string): string {
  const kebab = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/gi, "")
    .toLowerCase();
  return kebab.replace(/^-+|-+$/g, "");
}
