import assert from "node:assert/strict";
import { test } from "node:test";
import * as oidc from "openid-client";

process.env.YPAGE_MANAGED = "true";
process.env.YPAGE_DB_PATH = ":memory:";

const { initialize, setupInput, addAccount, accountInput, createDirectoryGroup, resetAccountPassword, setAccountGroups } = await import("@/lib/directory");
const { clientInput, deleteClient, editClient, listClients, readClientSecret, registerClient, rotateClientSecret } = await import("@/lib/oidc/clients");
const { startOidcServer } = await import("@/lib/oidc/provider");
const { oidcInternalOrigin } = await import("@/lib/oidc/paths");
const { finishOidc, startOidc } = await import("@/lib/auth/oidc");
const { issueAuthToken, makeSessionUser, getCurrentSession } = await import("@/lib/auth/session");
const { newApp, newGroup } = await import("@/lib/db/schema");
const { createApp, createGroup, listApps, updateSettings } = await import("@/lib/db/store");

const issuer = "https://page.example.org";
const callback = "https://notes.example.org/auth/callback";
const logoutCallback = "https://notes.example.org/signed-out";
const browserCookies = new Map<string, string>();

async function browse(url: string | URL, form?: Record<string, string>, origin = issuer, withCookies = true, accept = "*/*") {
  const publicUrl = new URL(url, issuer);
  assert.equal(publicUrl.origin, issuer);
  const response = await fetch(new URL(publicUrl.pathname + publicUrl.search, oidcInternalOrigin), {
    redirect: "manual",
    headers: {
      accept,
      cookie: withCookies ? [...browserCookies].map(([key, value]) => `${key}=${value}`).join("; ") : "",
      ...(form && { origin }),
    },
    method: form ? "POST" : "GET",
    body: form && new URLSearchParams(form),
  });
  for (const cookie of response.headers.getSetCookie()) {
    const [pair, ...attributes] = cookie.split(";");
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (value) {
      browserCookies.set(name, value);
      assert(attributes.some((attribute) => attribute.trim().toLowerCase() === "secure"));
      assert(attributes.some((attribute) => attribute.trim().toLowerCase() === "samesite=lax"));
    } else {
      browserCookies.delete(name);
    }
  }
  return response;
}

function location(response: Response, status = 303) {
  assert.equal(response.status, status);
  const target = response.headers.get("location");
  assert(target);
  return target;
}

async function themedPage(response: Response, theme: "light" | "dark" | "system") {
  assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
  const html = await response.text();
  const root = html.match(/<html\b[^>]*>/)?.[0];
  assert(root);
  if (theme === "system") assert.doesNotMatch(root, /\bclass=/);
  else assert(root.includes(`class="${theme}"`), root);
  assert.match(html, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root:not\(\.light\)/);
  const light = html.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
  const dark = html.match(/:root\.dark\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(light, /--bg:\s*#f4f8f8/);
  assert.match(light, /--ink:\s*#162728/);
  assert.match(light, /--accent:\s*#087666/);
  assert.match(dark, /--bg:\s*#0e181c/);
  assert.match(dark, /--ink:\s*#eff8f7/);
  assert.match(dark, /--accent:\s*#73dec5/);
  assert.match(html, /--inv-bg:\s*var\(--accent\)/);
  assert.doesNotMatch(html, /#(?:f1ede6|0d0d0c|c84b24)\b/i);
  return html;
}

const internalFetch: oidc.CustomFetch = (input, init) => {
  const url = new URL(input);
  assert.equal(url.origin, issuer);
  return fetch(new URL(url.pathname + url.search, oidcInternalOrigin), init);
};

async function start(config: oidc.Configuration, redirect = callback, scope = "openid profile email groups", prompt?: string) {
  const verifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirect, scope, state, nonce, code_challenge_method: "S256",
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    ...(prompt && { prompt }),
  });
  return { url, checks: { pkceCodeVerifier: verifier, expectedState: state, expectedNonce: nonce, idTokenExpected: true } };
}

test("built-in OIDC serves live clients, consent, refresh, revocation, and logout", async () => {
  await startOidcServer();
  await initialize(setupInput.parse({
    site: issuer, username: "owner", password: "test-password", email: "owner@example.org",
  }));
  const editors = createDirectoryGroup("editors");
  setAccountGroups("owner", [editors.id]);
  const discovery = await browse("/.well-known/openid-configuration");
  assert.equal(discovery.status, 200);
  const metadata = await discovery.json();
  assert.equal(metadata.issuer, issuer);
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  const keyResponse = await browse(metadata.jwks_uri);
  assert.equal(keyResponse.status, 200);
  const { keys } = await keyResponse.json();
  assert.deepEqual(keys.map((key: { alg: string }) => key.alg).sort(), ["ES256", "RS256"]);
  assert.ok(keys.every((key: { d?: string }) => !key.d));
  assert.deepEqual(listClients(), []);

  const input = clientInput.parse({ name: "Notes", redirectUris: [callback], postLogoutRedirectUris: [logoutCallback] });
  assert.equal(clientInput.safeParse({ name: "LAN Tool", redirectUris: ["http://192.168.1.50:8080/callback"] }).success, true);
  const client = registerClient(input);
  assert.match(client.clientSecret, /^[a-f0-9]{64}$/);
  assert.equal("clientSecret" in listClients()[0], false);
  assert.equal(readClientSecret(client.clientId), client.clientSecret);
  const config = await oidc.discovery(new URL(issuer), client.clientId,
    { client_secret: client.clientSecret, id_token_signed_response_alg: "RS256" },
    oidc.ClientSecretPost(client.clientSecret),
    { [oidc.customFetch]: internalFetch, execute: [oidc.enableNonRepudiationChecks] },
  );

  const badRedirect = await start(config, "https://notes.example.org/other");
  const bad = await browse(badRedirect.url);
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get("location"), null);
  assert.match(await themedPage(bad, "system"), /认证请求失败/);

  const flow = await start(config, callback, "openid profile email groups offline_access", "consent");
  const noPkce = new URL(flow.url);
  noPkce.searchParams.delete("code_challenge");
  noPkce.searchParams.delete("code_challenge_method");
  assert.match(location(await browse(noPkce)), /^\/interaction\//);

  const login = location(await browse(flow.url));
  assert.match(login, /^\/interaction\//);
  assert.equal((await browse(login, undefined, issuer, false)).status, 410);
  assert.equal((await browse(`${login}/icon`)).status, 404);
  assert.deepEqual(await (await browse(login)).json(), {
    clientName: "Notes", prompt: "login", scopes: ["openid", "profile", "email", "groups", "offline_access"], claims: [],
  });
  assert.equal((await browse(login, { action: "login", username: "owner", password: "test-password" }, "https://outside.example.org")).status, 403);
  assert.match(location(await browse(login, { action: "login", username: "owner", password: "wrong" })), /error=credentials$/);
  const resume = location(await browse(login, { action: "login", username: "OWNER", password: "test-password" }, issuer, true, "text/html"));
  assert.match(resume, /^https:\/\/page\.example\.org\/authorize\//);
  const consent = location(await browse(resume));
  const interaction = await (await browse(consent)).json();
  assert.equal(interaction.prompt, "consent");
  assert.equal(interaction.clientOrigin, "https://notes.example.org");
  assert.deepEqual(interaction.account, { username: "owner", email: "owner@example.org" });
  assert.equal((await browse(`${consent}/icon`, undefined, issuer, false)).status, 410);
  const callbackUrl = new URL(location(await browse(location(await browse(consent, { action: "consent" }, issuer, true, "text/html")))));

  const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, flow.checks);
  assert.equal(tokens.claims()?.preferred_username, "owner");
  assert.deepEqual(tokens.claims()?.groups, ["editors"]);
  assert(tokens.refresh_token);
  const user = await oidc.fetchUserInfo(config, tokens.access_token, tokens.claims()!.sub);
  assert.equal(user.email, "owner@example.org");
  assert.deepEqual(user.groups, ["editors"]);
  const fresh = await oidc.refreshTokenGrant(config, tokens.refresh_token);

  const sso = await start(config);
  assert.match(location(await browse(sso.url)), /^https:\/\/notes\.example\.org\/auth\/callback\?/);
  const portal = await startOidc("/");
  const portalCallback = new URL(location(await browse(portal.url)));
  const portalClaims = await finishOidc(portalCallback.search, portal.flow);
  assert.equal(portalClaims.sub, tokens.claims()?.sub);
  const portalToken = await issueAuthToken("session", makeSessionUser(portalClaims), 3600);
  assert.equal((await getCurrentSession(portalToken))?.username, "owner");

  await oidc.tokenRevocation(config, fresh.access_token, { token_type_hint: "access_token" });
  await assert.rejects(oidc.fetchUserInfo(config, fresh.access_token, user.sub));
  await assert.rejects(oidc.authorizationCodeGrant(config, callbackUrl, flow.checks), { error: "invalid_grant" });
  await assert.rejects(oidc.refreshTokenGrant(config, fresh.refresh_token ?? tokens.refresh_token), { error: "invalid_grant" });

  const rotated = rotateClientSecret(client.clientId);
  assert.notEqual(rotated.clientSecret, client.clientSecret);
  const staleSecret = await fetch(new URL("/api/oidc/token", oidcInternalOrigin), {
    method: "POST",
    body: new URLSearchParams({
      client_id: client.clientId, client_secret: client.clientSecret,
      grant_type: "refresh_token", refresh_token: tokens.refresh_token,
    }),
  });
  assert.equal((await staleSecret.json()).error, "invalid_client");
  const newRedirect = "https://notes.example.org/new";
  editClient(client.clientId, { ...input, redirectUris: [newRedirect], skipConsent: true });
  assert.equal((await browse((await start(config)).url)).status, 400);
  const rotatedConfig = await oidc.discovery(new URL(issuer), client.clientId,
    { client_secret: rotated.clientSecret },
    oidc.ClientSecretPost(rotated.clientSecret), { [oidc.customFetch]: internalFetch },
  );
  const updated = await start(rotatedConfig, newRedirect);
  const updatedCallback = new URL(location(await browse(updated.url)));
  assert.equal(updatedCallback.origin + updatedCallback.pathname, newRedirect);
  const updatedTokens = await oidc.authorizationCodeGrant(rotatedConfig, updatedCallback, updated.checks);
  assert.equal((await oidc.fetchUserInfo(rotatedConfig, updatedTokens.access_token, user.sub)).sub, user.sub);
  deleteClient(client.clientId);
  await assert.rejects(oidc.fetchUserInfo(rotatedConfig, updatedTokens.access_token, user.sub));
  assert.equal((await browse(updated.url)).status, 400);
  assert.deepEqual(listClients(), []);

  const logoutClient = registerClient(input);
  const passBrandName = `山 & "泉" '茶' </title><script>1</script>`;
  const escapedBrand = "山 &amp; &quot;泉&quot; &#39;茶&#39; &lt;/title&gt;&lt;script&gt;1&lt;/script&gt;";
  updateSettings({ passBrandName, defaultTheme: "dark" });
  browserCookies.set("ypage-theme", "light");
  const logoutPage = await browse(`/logout?client_id=${logoutClient.clientId}&post_logout_redirect_uri=${encodeURIComponent(logoutCallback)}&state=test-state`);
  const logoutHtml = await themedPage(logoutPage, "light");
  assert(logoutHtml.includes(`<title>退出 ${escapedBrand}</title>`));
  assert(logoutHtml.includes(`<h1>退出 ${escapedBrand}</h1>`));
  assert.doesNotMatch(logoutHtml, /<script>|YPASS/);
  assert.match(logoutHtml, /<form id="op\.logoutForm"/);
  assert.match(logoutHtml, /<button [^>]*form="op\.logoutForm" name="logout" value="yes"/);
  const xsrf = logoutHtml.match(/name="xsrf" value="([^"]+)"/)?.[1];
  assert(xsrf);
  assert.equal(location(await browse("/logout/confirm", { xsrf, logout: "yes" })), logoutCallback + "?state=test-state");
  assert.equal(await getCurrentSession(portalToken), null);

  browserCookies.delete("ypage-theme");
  const successHtml = await themedPage(await browse("/logout/success"), "dark");
  assert(successHtml.includes(`<title>已退出 ${escapedBrand}</title>`));
  assert(successHtml.includes(`<h1>已退出 ${escapedBrand}</h1>`));
  assert.doesNotMatch(successHtml, /<script>|YPASS/);
  assert(successHtml.includes(`href="${issuer}"`));

  updateSettings({ defaultTheme: "light" });
  for (const [cookie, theme] of [["invalid", "light"], ["dark", "dark"], ["system", "system"]] as const) {
    browserCookies.set("ypage-theme", cookie);
    const error = await browse("/logout?client_id=unknown", undefined, issuer, true, "text/html");
    assert.equal(error.status, 400);
    assert.match(await themedPage(error, theme), /应用未注册或已停用/);
  }
  browserCookies.delete("ypage-theme");

  await addAccount(accountInput.parse({ username: "member", password: "test-password" }));
  const nextPortal = await startOidc("/");
  const memberLogin = location(await browse(nextPortal.url));
  const memberResume = location(await browse(memberLogin, { action: "login", username: "member", password: "test-password" }));
  const memberCallback = new URL(location(await browse(memberResume)));
  const memberClaims = await finishOidc(memberCallback.search, nextPortal.flow);
  const memberToken = await issueAuthToken("session", makeSessionUser(memberClaims), 3600);
  assert.equal((await getCurrentSession(memberToken))?.username, "member");

  const group = createGroup(newGroup.parse({ name: "Navigation" }));
  const scopedApp = createApp(newApp.parse({
    name: "Members' notes", url: "https://notes.example.org", groupId: group.id, allowedGroupIds: [editors.id],
    newOidcClient: { ...input, skipConsent: true },
  }));
  const scopedClient = listClients().find((item) => item.clientId === scopedApp.oidcClientId)!;
  const scopedConfig = await oidc.discovery(new URL(issuer), scopedClient.clientId,
    { client_secret: readClientSecret(scopedClient.clientId) },
    oidc.ClientSecretPost(readClientSecret(scopedClient.clientId)), { [oidc.customFetch]: internalFetch },
  );
  const scopedFlow = await start(scopedConfig, callback, "openid profile offline_access", "consent");
  const denied = new URL(location(await browse(scopedFlow.url)));
  assert.equal(denied.searchParams.get("error"), "access_denied");
  assert.equal(denied.searchParams.get("code"), null);
  assert.equal(listApps()[0].oidcVerifiedAt, null);

  setAccountGroups("member", [editors.id]);
  const consentPath = location(await browse(scopedFlow.url));
  assert.match(consentPath, /^\/interaction\//);
  const authorized = new URL(location(await browse(location(await browse(consentPath, { action: "consent" })))));
  assert(authorized.searchParams.has("code"));
  assert.equal(listApps()[0].oidcVerifiedAt, null);
  const scopedTokens = await oidc.authorizationCodeGrant(scopedConfig, authorized, scopedFlow.checks);
  assert(scopedTokens.refresh_token);
  assert(listApps()[0].oidcVerifiedAt);

  setAccountGroups("member", []);
  await assert.rejects(oidc.refreshTokenGrant(scopedConfig, scopedTokens.refresh_token), { error: "invalid_grant" });
  await assert.rejects(oidc.fetchUserInfo(scopedConfig, scopedTokens.access_token, memberClaims.sub as string));
  browserCookies.clear();
  const restrictedLogin = location(await browse((await start(scopedConfig)).url));
  const restrictedResume = location(await browse(restrictedLogin, {
    action: "login", username: "member", password: "test-password",
  }));
  assert.equal(new URL(location(await browse(restrictedResume))).searchParams.get("error"), "access_denied");

  rotateClientSecret(scopedClient.clientId);
  assert.equal(listApps()[0].oidcVerifiedAt, null);
  deleteClient(scopedClient.clientId);
  assert.equal(listApps()[0].oidcClientId, null);
  assert.equal(listApps()[0].ssoEnabled, false);
  assert.deepEqual(listApps()[0].allowedGroupIds, [editors.id]);
  await resetAccountPassword("member", "new-password");
  assert.equal(await getCurrentSession(memberToken), null);
});
