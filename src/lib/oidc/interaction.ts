import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { errors, type Provider } from "oidc-provider";
import { authenticate, usernameParam } from "../directory";
import type { OidcInteraction } from "../portal-types";

const attemptWindow = 5 * 60_000;
const attempts = new Map<string, { count: number; expires: number }>();
const submitting = new Set<string>();
let verifying = 0;

export function purgeLoginAttempts(now = Date.now()) {
  for (const [key, value] of attempts) {
    if (value.expires <= now) attempts.delete(key);
  }
}

function takeAttempt(key: string, limit: number, now: number) {
  const attempt = attempts.get(key);
  if (attempt && attempt.expires > now) {
    if (attempt.count >= limit) return false;
    attempt.count++;
    return true;
  }
  attempts.set(key, { count: 1, expires: now + attemptWindow });
  return true;
}

function allowLogin(request: IncomingMessage, username: string) {
  // The outer reverse proxy sets this header from the socket's client address.
  const header = request.headers["x-forwarded-for"];
  const forwarded = (Array.isArray(header) ? header.at(-1) : header)?.split(",").at(-1)?.trim();
  const ip = forwarded && isIP(forwarded) ? forwarded : request.socket.remoteAddress;
  const now = Date.now();
  if (attempts.size >= 10_000) purgeLoginAttempts(now);
  return verifying < 8 && attempts.size < 10_000 &&
    takeAttempt(`ip:${ip}`, 30, now) && takeAttempt(`login:${ip}:${username}`, 8, now);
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

export async function handleInteraction(provider: Provider, request: IncomingMessage, response: ServerResponse, path: string, uid: string) {
  response.setHeader("Cache-Control", "no-store");
  const posting = request.method === "POST";
  if (posting && (request.headers.origin !== provider.issuer || request.headers["sec-fetch-site"] === "cross-site")) {
    return reply(response, 403);
  }
  if (!posting && request.method !== "GET") return reply(response, 405);
  if (posting && submitting.has(uid)) return reply(response, 409);
  if (posting) submitting.add(uid);

  try {
    const interaction = await provider.interactionDetails(request, response);
    const { params, prompt, session, grantId } = interaction;
    if (interaction.uid !== uid || interaction.result || typeof params.client_id !== "string") return reply(response, 410);

    const client = await provider.Client.find(params.client_id);
    if (!client || typeof params.redirect_uri !== "string" || !client.redirectUriAllowed(params.redirect_uri)) {
      return reply(response, 410);
    }
    if (prompt.name !== "login" && prompt.name !== "consent") return reply(response, 410);
    if (!posting) {
      const scopes = typeof params.scope === "string" ? params.scope.split(" ") : [];
      const claims = stringArray(prompt.details.missingOIDCClaims);
      return reply(response, 200, { clientName: client.clientName ?? client.clientId, prompt: prompt.name, scopes, claims });
    }

    const form = await readForm(request);
    if (!form) return reply(response, 400);
    if (form.get("action") === "cancel") {
      await provider.interactionFinished(request, response, { error: "access_denied" }, { mergeWithLastSubmission: false });
      return;
    }
    if (prompt.name === "login" && form.get("action") === "login") {
      const username = usernameParam.safeParse(form.get("username"));
      const password = form.get("password");
      if (!username.success || !password || password.length > 256) return retry(response, path, "credentials");
      if (!allowLogin(request, username.data)) return retry(response, path, "rate_limit");
      verifying++;
      let accountId: string | undefined;
      try {
        accountId = await authenticate(username.data, password);
      } finally {
        verifying--;
      }
      if (!accountId) return retry(response, path, "credentials");
      await provider.interactionFinished(request, response, { login: { accountId, amr: ["pwd"] } }, { mergeWithLastSubmission: false });
      return;
    }
    if (prompt.name === "consent" && form.get("action") === "consent" && session?.accountId) {
      const existing = grantId && await provider.Grant.find(grantId);
      const grant = existing || new provider.Grant({ accountId: session.accountId, clientId: client.clientId });
      grant.addOIDCScope(stringArray(prompt.details.missingOIDCScope));
      grant.addOIDCClaims(stringArray(prompt.details.missingOIDCClaims));
      await provider.interactionFinished(request, response, { consent: { grantId: await grant.save() } });
      return;
    }
    return reply(response, 400);
  } catch (error) {
    if (error instanceof errors.OIDCProviderError) return reply(response, 410);
    throw error;
  } finally {
    if (posting) submitting.delete(uid);
  }
}
