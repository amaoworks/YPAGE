import { errors, type Adapter, type AdapterPayload } from "oidc-provider";
import { getDb } from "../db/index";
import { clientAllowsAccount, clientMetadata } from "./clients";

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function purgeExpiredPayloads() {
  getDb().prepare("DELETE FROM oidc_payloads WHERE expires_at <= ?").run(nowSeconds());
}

type PayloadRow = { payload: string; consumed_at: number | null };

export class SqliteAdapter implements Adapter {
  private readonly type: string;

  constructor(type: string) {
    this.type = type;
  }

  async upsert(id: string, payload: AdapterPayload, expiresIn?: number) {
    const db = getDb();
    const clientId = payload.clientId ?? (typeof payload.params?.client_id === "string" ? payload.params.client_id : null);
    const accountId = payload.result?.login?.accountId ?? payload.accountId ?? payload.session?.accountId ?? null;
    if (clientId && !clientMetadata(clientId)) throw new errors.InvalidClient("客户端不存在");
    if (accountId && !db.prepare("SELECT 1 FROM users WHERE id = ? AND disabled = 0").get(accountId)) {
      throw new errors.InvalidGrant("账号不可用");
    }
    if (clientId && accountId && !clientAllowsAccount(clientId, accountId)) {
      throw new errors.AccessDenied("此账号没有访问该应用的权限");
    }
    if (payload.grantId && !db.prepare("SELECT 1 FROM oidc_payloads WHERE type = 'Grant' AND id = ?").get(payload.grantId)) {
      throw new errors.InvalidGrant("授权记录已失效");
    }
    db.prepare(`
      INSERT INTO oidc_payloads (type, id, payload, grant_id, uid, user_code, client_id, account_id, portal_sid, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (type, id) DO UPDATE SET
        payload = excluded.payload, grant_id = excluded.grant_id, uid = excluded.uid, user_code = excluded.user_code,
        client_id = excluded.client_id, account_id = excluded.account_id, portal_sid = excluded.portal_sid, expires_at = excluded.expires_at
    `).run(this.type, id, JSON.stringify(payload), payload.grantId ?? null, payload.uid ?? null,
      payload.userCode ?? null, clientId, accountId,
      this.type === "Session" ? payload.authorizations?.ypage?.sid ?? null : null,
      expiresIn === undefined ? null : nowSeconds() + expiresIn);
  }

  private read(column: "id" | "uid" | "user_code", value: string): AdapterPayload | undefined {
    const row = getDb().prepare(`
      SELECT payload, consumed_at FROM oidc_payloads
      WHERE type = ? AND ${column} = ? AND (expires_at IS NULL OR expires_at > ?)
    `).get(this.type, value, nowSeconds()) as PayloadRow | undefined;
    if (!row) return;
    const payload: AdapterPayload = JSON.parse(row.payload);
    if (row.consumed_at !== null) payload.consumed = row.consumed_at;
    return payload;
  }

  async find(id: string) {
    if (this.type === "Client") return clientMetadata(id);
    return this.read("id", id);
  }

  async findByUid(uid: string) {
    return this.read("uid", uid);
  }

  async findByUserCode(userCode: string) {
    return this.read("user_code", userCode);
  }

  async consume(id: string) {
    const now = nowSeconds();
    const result = getDb().prepare(`
      UPDATE oidc_payloads SET consumed_at = ?
      WHERE type = ? AND id = ? AND consumed_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
    `).run(now, this.type, id, now);
    if (!result.changes) throw new errors.InvalidGrant("授权凭据已使用或过期");
  }

  async destroy(id: string) {
    getDb().prepare("DELETE FROM oidc_payloads WHERE type = ? AND id = ?").run(this.type, id);
  }

  async revokeByGrantId(grantId: string) {
    getDb().prepare("DELETE FROM oidc_payloads WHERE type = ? AND grant_id = ?").run(this.type, grantId);
  }
}
