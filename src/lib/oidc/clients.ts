import { randomBytes } from "node:crypto";
import { z } from "zod";
import { callbackPath } from "../config";
import { getDb, transaction } from "../db/index";
import { ApiError } from "../http/api";
import { installation } from "../installation";
import type { OidcClient } from "../portal-types";

const callback = z.string().trim().min(1).max(2048).refine((value) => {
  const url = URL.parse(value);
  const loopback = url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return /^https?:\/\//i.test(value) && url && (url.protocol === "https:" || (url.protocol === "http:" && loopback)) &&
    !url.username && !url.password && !value.includes("#") && !/[\\\s]/.test(value);
}, "请填写完整的 HTTPS 地址。本地回调可使用 HTTP localhost，地址不能包含片段或凭据");

const callbacks = z.array(callback).max(20).transform((values) => [...new Set(values)]);
export const clientInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  redirectUris: callbacks.refine((values) => values.length > 0, "至少填写一个回调地址"),
  postLogoutRedirectUris: callbacks.default([]),
  tokenEndpointAuthMethod: z.enum(["client_secret_post", "client_secret_basic"]).default("client_secret_post"),
  skipConsent: z.boolean().default(false),
});
export const clientIdParam = z.string().regex(/^app_[a-f0-9]{24}$/);

type ClientRow = {
  client_id: string;
  client_secret: string;
  name: string;
  redirect_uris: string;
  post_logout_redirect_uris: string;
  token_endpoint_auth_method: OidcClient["tokenEndpointAuthMethod"];
  skip_consent: number;
  created_at: string;
};

function publicClient(row: ClientRow): OidcClient {
  return {
    clientId: row.client_id,
    name: row.name,
    redirectUris: JSON.parse(row.redirect_uris),
    postLogoutRedirectUris: JSON.parse(row.post_logout_redirect_uris),
    tokenEndpointAuthMethod: row.token_endpoint_auth_method,
    skipConsent: Boolean(row.skip_consent),
    createdAt: row.created_at,
  };
}

export function listClients(): OidcClient[] {
  return (getDb().prepare("SELECT * FROM oidc_clients ORDER BY created_at DESC, client_id").all() as ClientRow[])
    .map(publicClient);
}

function requireClient(clientId: string): ClientRow {
  const row = getDb().prepare("SELECT * FROM oidc_clients WHERE client_id = ?").get(clientId) as ClientRow | undefined;
  if (!row) throw new ApiError(404, "not_found", "客户端不存在");
  return row;
}

export function registerClient(input: z.infer<typeof clientInput>) {
  const clientId = "app_" + randomBytes(12).toString("hex");
  const clientSecret = randomBytes(32).toString("hex");
  getDb().prepare(`
    INSERT INTO oidc_clients (client_id, client_secret, name, redirect_uris, post_logout_redirect_uris,
      token_endpoint_auth_method, skip_consent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(clientId, clientSecret, input.name, JSON.stringify(input.redirectUris),
    JSON.stringify(input.postLogoutRedirectUris), input.tokenEndpointAuthMethod, Number(input.skipConsent), new Date().toISOString());
  return { ...publicClient(requireClient(clientId)), clientSecret };
}

export function editClient(clientId: string, input: z.infer<typeof clientInput>) {
  const db = getDb();
  return transaction(db, () => {
    const before = requireClient(clientId);
    db.prepare(`
      UPDATE oidc_clients SET name = ?, redirect_uris = ?, post_logout_redirect_uris = ?,
        token_endpoint_auth_method = ?, skip_consent = ? WHERE client_id = ?
    `).run(input.name, JSON.stringify(input.redirectUris), JSON.stringify(input.postLogoutRedirectUris),
      input.tokenEndpointAuthMethod, Number(input.skipConsent), clientId);
    if (before.skip_consent && !input.skipConsent) revokeClient(clientId);
    return publicClient(requireClient(clientId));
  });
}

function revokeClient(clientId: string) {
  getDb().prepare("DELETE FROM oidc_payloads WHERE client_id = ?").run(clientId);
}

export function rotateClientSecret(clientId: string) {
  const db = getDb();
  const clientSecret = randomBytes(32).toString("hex");
  return transaction(db, () => {
    if (!db.prepare("UPDATE oidc_clients SET client_secret = ? WHERE client_id = ?").run(clientSecret, clientId).changes) {
      throw new ApiError(404, "not_found", "客户端不存在");
    }
    revokeClient(clientId);
    return { ...publicClient(requireClient(clientId)), clientSecret };
  });
}

export function deleteClient(clientId: string) {
  const db = getDb();
  transaction(db, () => {
    if (!db.prepare("DELETE FROM oidc_clients WHERE client_id = ?").run(clientId).changes) {
      throw new ApiError(404, "not_found", "客户端不存在");
    }
    revokeClient(clientId);
  });
}

export function clientMetadata(clientId: string) {
  if (clientId === "ypage") {
    const setup = installation();
    if (!setup?.ready) return;
    return {
      client_id: clientId,
      client_secret: setup.clientSecret,
      client_name: "YPAGE",
      redirect_uris: [setup.site + callbackPath],
      grant_types: ["authorization_code"],
      token_endpoint_auth_method: "client_secret_post" as const,
    };
  }
  const row = getDb().prepare("SELECT * FROM oidc_clients WHERE client_id = ?").get(clientId) as ClientRow | undefined;
  if (!row) return;
  const client = publicClient(row);
  return {
    client_id: clientId,
    client_secret: row.client_secret,
    client_name: client.name,
    redirect_uris: client.redirectUris,
    post_logout_redirect_uris: client.postLogoutRedirectUris,
    token_endpoint_auth_method: client.tokenEndpointAuthMethod,
    grant_types: ["authorization_code", "refresh_token"],
  };
}

export function skipsConsent(clientId: string): boolean {
  return clientId === "ypage" || Boolean(getDb().prepare("SELECT skip_consent FROM oidc_clients WHERE client_id = ?").get(clientId)?.skip_consent);
}
