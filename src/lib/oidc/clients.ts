import { randomBytes } from "node:crypto";
import { allowsGroupMember } from "../catalog-access";
import { callbackPath } from "../config";
import { getDb, transaction } from "../db/index";
import { ApiError } from "../http/api";
import { installation } from "../installation";
import type { ClientOption, OidcClient } from "../portal-types";
import type { ClientInput } from "./client-input";

export { clientIdParam, clientInput } from "./client-input";

type ClientRow = {
  client_id: string;
  client_secret: string;
  name: string;
  redirect_uris: string;
  post_logout_redirect_uris: string;
  token_endpoint_auth_method: OidcClient["tokenEndpointAuthMethod"];
  skip_consent: number;
  created_at: string;
  verified_at: string | null;
  allowed_group_ids: string | null;
};

function publicClient(row: ClientRow): OidcClient {
  return {
    clientId: row.client_id,
    clientSecret: row.client_secret,
    name: row.name,
    redirectUris: JSON.parse(row.redirect_uris),
    postLogoutRedirectUris: JSON.parse(row.post_logout_redirect_uris),
    tokenEndpointAuthMethod: row.token_endpoint_auth_method,
    skipConsent: Boolean(row.skip_consent),
    createdAt: row.created_at,
    verifiedAt: row.verified_at,
    allowedGroupIds: row.allowed_group_ids === null ? null : JSON.parse(row.allowed_group_ids),
  };
}

export function summarizeClient({ clientSecret: _secret, ...summary }: OidcClient) {
  return summary;
}

export function readClientSecret(clientId: string) {
  return requireClient(clientId).client_secret;
}

export function listClients() {
  return (getDb().prepare("SELECT * FROM oidc_clients ORDER BY created_at DESC, client_id").all() as ClientRow[])
    .map((row) => summarizeClient(publicClient(row)));
}

export function listClientOptions(): ClientOption[] {
  const rows = getDb().prepare(`
    SELECT client_id AS clientId, oidc_clients.name, oidc_clients.allowed_group_ids AS allowedGroupIds,
      apps.id AS appId FROM oidc_clients
    LEFT JOIN apps ON apps.oidc_client_id = oidc_clients.client_id
    ORDER BY oidc_clients.name, client_id
  `).all() as
    (Omit<ClientOption, "allowedGroupIds"> & { allowedGroupIds: string | null })[];
  return rows.map((row) => ({
    ...row,
    allowedGroupIds: row.allowedGroupIds === null ? null : JSON.parse(row.allowedGroupIds),
  }));
}

function requireClient(clientId: string): ClientRow {
  const row = getDb().prepare("SELECT * FROM oidc_clients WHERE client_id = ?").get(clientId) as ClientRow | undefined;
  if (!row) throw new ApiError(404, "not_found", "客户端不存在");
  return row;
}

export function registerClient(input: ClientInput) {
  const clientId = "app_" + randomBytes(12).toString("hex");
  const clientSecret = randomBytes(32).toString("hex");
  getDb().prepare(`
    INSERT INTO oidc_clients (client_id, client_secret, name, redirect_uris, post_logout_redirect_uris,
      token_endpoint_auth_method, skip_consent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(clientId, clientSecret, input.name, JSON.stringify(input.redirectUris),
    JSON.stringify(input.postLogoutRedirectUris), input.tokenEndpointAuthMethod, Number(input.skipConsent), new Date().toISOString());
  return publicClient(requireClient(clientId));
}

export function editClient(clientId: string, input: ClientInput) {
  const db = getDb();
  return transaction(db, () => {
    const before = requireClient(clientId);
    const redirectUris = JSON.stringify(input.redirectUris);
    const changedConnection = redirectUris !== before.redirect_uris ||
      input.tokenEndpointAuthMethod !== before.token_endpoint_auth_method;
    db.prepare(`
      UPDATE oidc_clients SET name = ?, redirect_uris = ?, post_logout_redirect_uris = ?,
        token_endpoint_auth_method = ?, skip_consent = ?, verified_at = ? WHERE client_id = ?
    `).run(input.name, redirectUris, JSON.stringify(input.postLogoutRedirectUris),
      input.tokenEndpointAuthMethod, Number(input.skipConsent), changedConnection ? null : before.verified_at, clientId);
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
    if (!db.prepare("UPDATE oidc_clients SET client_secret = ?, verified_at = NULL WHERE client_id = ?").run(clientSecret, clientId).changes) {
      throw new ApiError(404, "not_found", "客户端不存在");
    }
    revokeClient(clientId);
    return publicClient(requireClient(clientId));
  });
}

export function deleteClient(clientId: string) {
  const db = getDb();
  transaction(db, () => {
    db.prepare("UPDATE apps SET sso_enabled = 0, updated_at = ? WHERE oidc_client_id = ?")
      .run(new Date().toISOString(), clientId);
    if (!db.prepare("DELETE FROM oidc_clients WHERE client_id = ?").run(clientId).changes) {
      throw new ApiError(404, "not_found", "客户端不存在");
    }
    revokeClient(clientId);
  });
}

export function clientAllowsAccount(clientId: string, accountId: string): boolean {
  if (clientId === "ypage") return true;
  return Boolean(getDb().prepare(`
    SELECT 1 FROM oidc_clients WHERE client_id = ? AND (
      EXISTS (
        SELECT 1 FROM users JOIN installation ON installation.owner = users.username
        WHERE users.id = ? AND users.disabled = 0
      ) OR ${allowsGroupMember}
    )
  `).get(clientId, accountId, accountId));
}

export function verifyClientConnection(clientId: string) {
  if (clientId === "ypage") return;
  getDb().prepare("UPDATE oidc_clients SET verified_at = ? WHERE client_id = ? AND verified_at IS NULL")
    .run(new Date().toISOString(), clientId);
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
