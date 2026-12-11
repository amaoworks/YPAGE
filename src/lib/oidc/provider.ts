import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import Provider, { errors, type Configuration } from "oidc-provider";
import { oidcScope } from "../config";
import { accountGroups, findUser } from "../directory";
import { installation, managed, type Installation } from "../installation";
import { SqliteAdapter, purgeExpiredPayloads } from "./adapter";
import { clientAllowsAccount, skipsConsent, verifyClientConnection } from "./clients";
import { handleInteraction } from "./interaction";
import { loadSigningKeys } from "./keys";
import { interactionIconPath, interactionPath, isOidcEndpoint, oidcInternalOrigin, oidcRoutes } from "./paths";

const day = 86400;

function logoutPage(title: string, content = "") {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light dark;--bg:#f1ede6;--card:#faf8f4;--ink:#191714;--muted:#6c655c;--line:rgba(28,24,19,.1);--btn:#1c1916;--btn-ink:#f7f4ee;--dot:#c84b24}@media(prefers-color-scheme:dark){:root{--bg:#0d0d0c;--card:#1a1917;--ink:#f3efe8;--muted:#948d83;--line:rgba(255,248,236,.1);--btn:#f1ece2;--btn-ink:#141311;--dot:#e86d44}}*{box-sizing:border-box}body{margin:0;font:14px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC",sans-serif;color:var(--ink);background:var(--bg);min-height:100dvh;display:grid;place-items:center;padding:24px 16px}main{width:min(420px,100%);padding:28px;border:1px solid var(--line);border-radius:18px;background:var(--card);box-shadow:0 14px 36px -12px rgba(0,0,0,.18)}h1{margin:0 0 8px;font-size:19px;letter-spacing:-.025em;display:flex;align-items:center;gap:9px}h1::before{content:"";width:7px;height:7px;border-radius:999px;background:var(--dot)}p{margin:0 0 18px;color:var(--muted)}button{font:inherit;font-weight:600;padding:9px 16px;border:none;border-radius:9px;background:var(--btn);color:var(--btn-ink);cursor:pointer}</style></head>
<body><main><h1>${title}</h1>${content}</main></body></html>`;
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
          ctx.body = logoutPage("退出 YPASS", `${form}<p>确认结束当前浏览器的单点登录会话。</p><button type="submit" form="op.logoutForm" name="logout" value="yes">确认退出</button>`);
        },
        postLogoutSuccessSource(ctx) {
          ctx.type = "html";
          ctx.body = logoutPage("已退出 YPASS");
        },
      },
    },
    renderError(ctx, out) {
      ctx.type = "html";
      if (out.error === "access_denied") {
        ctx.body = logoutPage("无法访问应用", "<p>当前账号没有获得此次授权。</p>");
        return;
      }
      ctx.body = logoutPage(out.error === "invalid_client" ? "应用未注册或已停用" : "认证请求失败", "<p>请从原应用重新发起请求。</p>");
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
