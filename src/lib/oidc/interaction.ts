import type { IncomingMessage, ServerResponse } from "node:http";
import { errors, type InteractionResults, type Provider } from "oidc-provider";
import { authenticate, findUser, usernameParam } from "../directory";
import { getFavicon } from "../favicon";
import type { OidcInteraction } from "../portal-types";
import { clientAllowsAccount } from "./clients";

const failureWindowMs = 5 * 60_000;
const maxFailures = 10;
const failures = new Map<string, { count: number; expires: number }>();

function isRateLimited(username: string, now = Date.now()) {
  const entry = failures.get(username);
  if (!entry) return false;
  if (entry.expires <= now) {
    failures.delete(username);
    return false;
  }
  return entry.count >= maxFailures;
}

function recordFailure(username: string, now = Date.now()) {
  const entry = failures.get(username);
  if (entry && entry.expires > now) {
    entry.count++;
  } else {
    failures.set(username, { count: 1, expires: now + failureWindowMs });
  }
}

async function readForm(request: IncomingMessage) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") return;
  const maxSize = 8192;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxSize) return;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

function reply(response: ServerResponse, status: number, body?: OidcInteraction) {
  response.statusCode = status;
  if (body) response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(body && JSON.stringify(body));
}

function retry(response: ServerResponse, path: string, error: "credentials" | "rate_limit") {
  response.writeHead(303, { Location: `${path}?error=${error}` }).end();
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export async function handleInteraction(provider: Provider, request: IncomingMessage, response: ServerResponse, path: string, uid: string, icon: boolean) {
  response.setHeader("Cache-Control", "no-store");
  const posting = request.method === "POST";
  if (icon && request.method !== "GET") return reply(response, 405);
  if (posting && (request.headers["sec-fetch-site"] === "cross-site" || (request.headers.origin && request.headers.origin !== provider.issuer))) {
    return reply(response, 403);
  }
  if (!posting && request.method !== "GET") return reply(response, 405);

  async function finish(result: InteractionResults, mergeWithLastSubmission = false) {
    const resume = await provider.interactionResult(request, response, result, { mergeWithLastSubmission });
    response.writeHead(303, { Location: resume }).end();
  }

  try {
    const interaction = await provider.interactionDetails(request, response);
    const { params, prompt, session, grantId } = interaction;
    if (interaction.uid !== uid || interaction.result || typeof params.client_id !== "string") return reply(response, 410);

    const client = await provider.Client.find(params.client_id);
    if (!client || typeof params.redirect_uri !== "string" || !client.redirectUriAllowed(params.redirect_uri)) {
      return reply(response, 410);
    }
    if (prompt.name !== "login" && prompt.name !== "consent") return reply(response, 410);
    const account = prompt.name === "consent" && session?.accountId ? findUser(session.accountId) : undefined;
    if (prompt.name === "consent" && !account) return reply(response, 410);
    if (!posting) {
      const clientName = client.clientName ?? client.clientId;
      const clientOrigin = new URL(params.redirect_uri).origin;
      if (icon) {
        if (!account) return reply(response, 404);
        const { body, type } = await getFavicon(clientOrigin);
        return response.writeHead(200, {
          "Content-Type": type,
          "Content-Security-Policy": "default-src 'none'; sandbox",
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin",
        }).end(body);
      }
      const scopes = typeof params.scope === "string" ? params.scope.split(" ") : [];
      const claims = stringArray(prompt.details.missingOIDCClaims);
      return reply(response, 200, account ? {
        clientName, prompt: "consent", scopes, claims, clientOrigin,
        account: { username: account.username, email: account.email },
      } : { clientName, prompt: "login", scopes, claims });
    }

    const form = await readForm(request);
    if (!form) return reply(response, 400);
    if (form.get("action") === "cancel") {
      await finish({ error: "access_denied" });
      return;
    }
    if (prompt.name === "login" && form.get("action") === "login") {
      const username = usernameParam.safeParse(form.get("username"));
      const password = form.get("password");
      if (!username.success || !password || password.length > 256) return retry(response, path, "credentials");
      if (isRateLimited(username.data)) return retry(response, path, "rate_limit");
      const accountId = await authenticate(username.data, password);
      if (!accountId) {
        recordFailure(username.data);
        return retry(response, path, "credentials");
      }
      failures.delete(username.data);
      if (!clientAllowsAccount(client.clientId, accountId)) {
        await finish({ error: "access_denied" });
        return;
      }
      await finish({ login: { accountId, amr: ["pwd"] } });
      return;
    }
    if (account && form.get("action") === "consent") {
      if (!clientAllowsAccount(client.clientId, account.id)) {
        await finish({ error: "access_denied" });
        return;
      }
      const existing = grantId && await provider.Grant.find(grantId);
      const grant = existing || new provider.Grant({ accountId: account.id, clientId: client.clientId });
      grant.addOIDCScope(stringArray(prompt.details.missingOIDCScope));
      grant.addOIDCClaims(stringArray(prompt.details.missingOIDCClaims));
      await finish({ consent: { grantId: await grant.save() } }, true);
      return;
    }
    return reply(response, 400);
  } catch (error) {
    if (error instanceof errors.OIDCProviderError) return reply(response, 410);
    throw error;
  }
}
