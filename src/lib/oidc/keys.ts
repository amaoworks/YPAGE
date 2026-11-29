import { generateKeyPairSync, randomUUID } from "node:crypto";
import { getDb, transaction } from "../db/index";
import type { JWKS } from "oidc-provider";

export function loadSigningKeys(): JWKS {
  const db = getDb();
  return transaction(db, () => {
    const select = db.prepare("SELECT jwk FROM oidc_keys WHERE retired_at IS NULL ORDER BY created_at, kid");
    let rows = select.all() as { jwk: string }[];
    if (rows.length === 0) {
      const insert = db.prepare("INSERT INTO oidc_keys (kid, jwk, created_at) VALUES (?, ?, ?)");
      const now = new Date().toISOString();
      const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
      const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
      for (const [alg, key] of [["RS256", rsa], ["ES256", ec]] as const) {
        const kid = randomUUID();
        insert.run(kid, JSON.stringify({ ...key.export({ format: "jwk" }), kid, alg, use: "sig" }), now);
      }
      rows = select.all() as { jwk: string }[];
    }
    return { keys: rows.map(({ jwk }) => JSON.parse(jwk)) };
  });
}
