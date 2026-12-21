import type { App } from "@/lib/db/schema";
import type { Probe, PortalUser, PublicOidc } from "@/lib/portal-types";

export const slowProbeMs = 800;

const accents = ["t-terracotta", "t-sage", "t-ochre", "t-slate", "t-ocean", "t-plum"] as const;

export function accentClass(key: string): string {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  return accents[hash % accents.length];
}

export function monogram(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "Y";
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)) {
      if (/\p{L}|\p{N}/u.test(segment)) return segment.toUpperCase();
    }
    const first = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(trimmed)][0]?.segment;
    if (first) return first.toUpperCase();
  }
  return ([...trimmed][0] ?? "Y").toUpperCase();
}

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

export function probeTone(probe: Pick<Probe, "stale" | "status" | "latencyMs"> | undefined): ProbeTone {
  if (!probe || probe.stale) return "pending";
  if (probe.status === "offline") return "offline";
  if (probe.status === "degraded" || probe.latencyMs >= slowProbeMs) return "degraded";
  return "online";
}

export function probeLabel(probe: Pick<Probe, "stale" | "status" | "httpStatus" | "latencyMs"> | undefined): string {
  if (!probe) return "···";
  if (probe.stale) return "已过期";
  if (probe.status === "offline") return "离线";
  if (probe.status === "degraded" && probe.httpStatus !== null) return `HTTP ${probe.httpStatus}`;
  return `${probe.latencyMs}ms`;
}

export function probeTitle(probe: Pick<Probe, "stale" | "status" | "httpStatus" | "latencyMs" | "checkedAt"> | undefined): string {
  if (!probe) return "等待健康检查结果";
  const parsedTime = new Date(probe.checkedAt);
  const timeSuffix = Number.isNaN(parsedTime.getTime())
    ? ""
    : ` · ${parsedTime.toLocaleTimeString("zh-CN", { hour12: false })}`;
  if (probe.stale) return `结果已过期，上次探测${timeSuffix}`;
  if (probe.status === "offline") {
    return `服务不可达或超时 · ${probe.latencyMs}ms${timeSuffix}`;
  }
  if (probe.status === "degraded") {
    return `HTTP ${probe.httpStatus ?? "异常"}（非 2xx-3xx） · ${probe.latencyMs}ms${timeSuffix}`;
  }
  const slow = probe.latencyMs >= slowProbeMs ? "（高延迟）" : "";
  return `HTTP ${probe.httpStatus ?? 200} · ${probe.latencyMs}ms${slow}${timeSuffix}`;
}

export const callbackPaths = {
  custom: "/api/auth/callback",
  authjs: "/api/auth/callback/ypass",
  proxy: "/oauth2/callback",
};
export type CallbackPreset = keyof typeof callbackPaths;

export function suggestCallbackUrl(appUrl: string, preset: CallbackPreset = "custom"): string {
  if (!isHttpUrl(appUrl)) return "";
  return `${new URL(appUrl).origin}${callbackPaths[preset]}`;
}

export function appSsoLabel(app: { ssoEnabled: boolean; oidcClientId?: string | null; oidcVerifiedAt?: string | null }): string {
  if (app.oidcClientId) return app.oidcVerifiedAt ? "SSO 已验证" : "SSO 待验证";
  return app.ssoEnabled ? "SSO 待绑定" : "";
}

export function appLaunchUrl(app: Pick<App, "url" | "oidcClientId" | "ssoLoginUrl">): string {
  return app.oidcClientId && app.ssoLoginUrl ? new URL(app.ssoLoginUrl).href : app.url;
}

function envValue(value: string): string {
  if (value === "") return "";
  if (/^[A-Za-z0-9_./:@-]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "")}"`;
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

export function toIconName(value: string): string {
  const kebab = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/gi, "")
    .toLowerCase();
  return kebab.replace(/^-+|-+$/g, "");
}
