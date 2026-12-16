import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import Provider, { errors, type Configuration, type KoaContextWithOIDC } from "oidc-provider";
import { oidcScope } from "../config";
import type { Settings } from "../db/schema";
import { getSettings } from "../db/store";
import { accountGroups, findUser } from "../directory";
import { installation, managed, type Installation } from "../installation";
import { SqliteAdapter, purgeExpiredPayloads } from "./adapter";
import { clientAllowsAccount, skipsConsent, verifyClientConnection } from "./clients";
import { handleInteraction } from "./interaction";
import { loadSigningKeys } from "./keys";
import { interactionIconPath, interactionPath, isOidcEndpoint, oidcInternalOrigin, oidcRoutes } from "./paths";

const day = 86400;

// These standalone pages don't load the portal stylesheet. Keep the colors in sync with tokens.css.
const darkTheme = `
  color-scheme: dark;
  --bg: #0e181c;
  --surface: rgb(28 43 48 / 85%);
  --ink: #eff8f7;
  --ink-muted: #a4b8ba;
  --line: rgb(220 255 250 / 12%);
  --accent: #73dec5;
  --accent-soft: rgb(115 222 197 / 13%);
  --inv-ink: #0e2b28;
  --shade: rgb(0 0 0 / 35%);
  --specular: inset 0 1px 0 rgb(255 255 255 / 4%);`;

const pageStyles = `
:root {
  color-scheme: light;
  --bg: #f4f8f8;
  --surface: rgb(255 255 255 / 78%);
  --ink: #162728;
  --ink-muted: #5b6d71;
  --line: rgb(22 65 68 / 12%);
  --accent: #087666;
  --accent-soft: rgb(8 126 106 / 10%);
  --inv-bg: var(--accent);
  --inv-ink: #fff;
  --inv-shadow: 0 3px 9px -3px rgb(0 103 90 / 30%), inset 0 1px 0 rgb(255 255 255 / 16%);
  --shade: rgb(22 61 66 / 10%);
  --specular: inset 0 1px 0 #fff;
  --shadow-float: 0 16px 42px -4px var(--shade), 0 4px 12px var(--shade);
  --radius-xl: 22px;
}
:root.dark { ${darkTheme} }
@media (prefers-color-scheme: dark) {
  :root:not(.light) { ${darkTheme} }
}
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 28px 16px;
  font: 14px/1.5 "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
  color: var(--ink);
  background: radial-gradient(ellipse at 8% 0%, var(--accent-soft), transparent 60%) var(--bg);
}
main {
  width: min(460px, 100%); padding: clamp(24px, 3vw, 32px); overflow-wrap: anywhere;
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-xl);
  box-shadow: var(--specular), var(--shadow-float); backdrop-filter: blur(18px) saturate(130%);
}
h1 { margin: 0; font-size: 18px; letter-spacing: -.03em; }
h1::before { content: ""; display: inline-block; width: 7px; height: 7px; margin-right: 9px; vertical-align: middle; border-radius: 50%; background: var(--accent); }
p { margin: 8px 0 0; color: var(--ink-muted); }
button, a {
  display: inline-flex; align-items: center; min-height: 32px; margin-top: 18px; padding: 0 14px;
  font: inherit; font-size: 13px; font-weight: 560; text-decoration: none; cursor: pointer;
  border: 1px solid transparent; border-radius: 9px;
  background: var(--inv-bg); color: var(--inv-ink); box-shadow: var(--inv-shadow);
}
button:hover, a:hover { filter: brightness(1.06); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`;

function escapeHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function renderPage(ctx: KoaContextWithOIDC, defaultTheme: Settings["defaultTheme"], title: string, contentHtml: string) {
  const stored = ctx.cookies.get("ypage-theme", { signed: false });
  const theme = stored === "light" || stored === "dark" || stored === "system" ? stored : defaultTheme;
  const themeClass = theme === "system" ? "" : ` class="${theme}"`;
  const heading = escapeHtml(title);

  ctx.type = "html";
  ctx.body = `<!DOCTYPE html><html lang="zh-CN"${themeClass}><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${heading}</title><style>${pageStyles}</style></head>
<body><main><h1>${heading}</h1>${contentHtml}</main></body></html>`;
}

function createProvider(setup: Installation) {
  const config: Configuration = {
    adapter: SqliteAdapter,
    jwks: loadSigningKeys(),
    cookies: {
      keys: [setup.sessionSecret],
      names: { session: "ypass_session", interaction: "ypass_interaction", resume: "ypass_resume" },
      long: { signed: true, httpOnly: true, sameSite: "lax", secure: true },
      short: { signed: true, httpOnly: true, sameSite: "lax", secure: true },
    },
    clientDefaults: { token_endpoint_auth_method: "client_secret_post", id_token_signed_response_alg: "RS256" },
    clientAuthMethods: ["client_secret_post", "client_secret_basic"],
    // The portal and other clients can read approved profile claims from the ID token.
    conformIdTokenClaims: false,
    responseTypes: ["code"],
    pkce: { required: () => false },
    scopes: [...oidcScope.split(" "), "offline_access"],
    claims: { openid: ["sub"], profile: ["name", "preferred_username"], email: ["email"], groups: ["groups"] },
    findAccount: (_ctx, sub, token) => {
      const user = findUser(sub);
      if (token?.clientId && !clientAllowsAccount(token.clientId, sub)) return;
      return user && {
        accountId: sub,
        claims: () => ({ sub, name: user.username, preferred_username: user.username, email: user.email ?? undefined, groups: accountGroups(sub) }),
      };
    },
    interactions: { url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
    async loadExistingGrant({ oidc }) {
      const { account, client, provider, result, session } = oidc;
      if (!account || !client || !session) return;
      if (!clientAllowsAccount(client.clientId, account.accountId)) {
        throw new errors.AccessDenied("此账号没有访问该应用的权限");
      }
      const grantId = result?.consent?.grantId ?? session.grantIdFor(client.clientId);
      const existing = grantId ? await provider.Grant.find(grantId) : undefined;
      if (!skipsConsent(client.clientId)) return existing;
      const grant = existing ?? new provider.Grant({ accountId: account.accountId, clientId: client.clientId });
      const grantedScopes = new Set(grant.getOIDCScopeEncountered().split(" "));
      const grantedClaims = new Set(grant.getOIDCClaimsEncountered());
      const scopes = [...oidc.requestParamOIDCScopes].filter((scope) => !grantedScopes.has(scope));
      const claims = [...oidc.requestParamClaims].filter((claim) => !grantedClaims.has(claim));
      if (scopes.length) grant.addOIDCScope(scopes);
      if (claims.length) grant.addOIDCClaims(claims);
      if (!existing || scopes.length || claims.length) await grant.save();
      return grant;
    },
    features: {
      devInteractions: { enabled: false },
      claimsParameter: { enabled: true },
      resourceIndicators: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      revocation: { enabled: true, allowedPolicy: (_ctx, client, token) => token.clientId === client.clientId },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource(ctx, form) {
          const { defaultTheme, passBrandName } = getSettings();
          renderPage(ctx, defaultTheme, `退出 ${passBrandName}`, `${form}
<p>确认结束当前浏览器的单点登录会话。</p>
<button type="submit" form="op.logoutForm" name="logout" value="yes">确认退出</button>`);
        },
        postLogoutSuccessSource(ctx) {
          const { defaultTheme, passBrandName } = getSettings();
          const link = setup.site ? `<a href="${escapeHtml(setup.site)}">返回站点</a>` : "";
          renderPage(ctx, defaultTheme, `已退出 ${passBrandName}`, link);
        },
      },
    },
    renderError(ctx, out) {
      const { defaultTheme } = getSettings();
      if (out.error === "access_denied") {
        renderPage(ctx, defaultTheme, "无法访问应用", "<p>当前账号没有获得此次授权。</p>");
        return;
      }
      const title = out.error === "invalid_client" ? "应用未注册或已停用" : "认证请求失败";
      renderPage(ctx, defaultTheme, title, "<p>请从原应用重新发起请求。</p>");
    },
    routes: oidcRoutes,
    ttl: {
      Interaction: 300, AuthorizationCode: 60, IdToken: 3600, AccessToken: 3600,
      Session: 30 * day, Grant: 30 * day, RefreshToken: 30 * day,
    },
  };

  const provider = new Provider(setup.issuer, config);
  provider.on("grant.success", ({ oidc }) => {
    if (oidc.params?.grant_type === "authorization_code" && oidc.client) {
      verifyClientConnection(oidc.client.clientId);
    }
  });
  provider.proxy = true;
  return provider;
}

function createRuntime(setup: Installation) {
  const provider = createProvider(setup);
  return { provider, callback: provider.callback() };
}

const runtime = globalThis as typeof globalThis & { ypageOidcServer?: Promise<void> };

export function startOidcServer() {
  if (!managed) return;
  return runtime.ypageOidcServer ??= new Promise<void>((resolve, reject) => {
    const saved = installation();
    let running = saved?.ready ? createRuntime(saved) : undefined;
    const address = new URL(oidcInternalOrigin);
    const server = createServer((request, response) => {
      void dispatch(request, response).catch((error: unknown) => {
        console.error("YPASS request failed", { name: error instanceof Error ? error.name : "unknown" });
        if (!response.headersSent) response.writeHead(500, { "Cache-Control": "no-store" });
        response.end();
      });
    });

    async function dispatch(request: IncomingMessage, response: ServerResponse) {
      const path = new URL(request.url ?? "/", oidcInternalOrigin).pathname;
      const icon = interactionIconPath.exec(path);
      const interaction = icon ?? interactionPath.exec(path);
      const setup = installation();
      if (!setup?.ready || (!interaction && !isOidcEndpoint(path))) {
        response.writeHead(404).end();
        return;
      }
      if (!running) running = createRuntime(setup);
      const issuer = new URL(setup.issuer);
      request.headers["x-forwarded-proto"] = issuer.protocol.slice(0, -1);
      request.headers["x-forwarded-host"] = issuer.host;
      if (interaction) {
        await handleInteraction(running.provider, request, response, path, interaction[1], Boolean(icon));
      } else {
        await running.callback(request, response);
      }
    }

    server.once("error", reject);
    server.listen(Number(address.port), address.hostname, () => {
      server.off("error", reject);
      const cleanup = setInterval(() => {
        purgeExpiredPayloads();
      }, 60_000);
      cleanup.unref();
      server.unref();
      resolve();
    });
  });
}
