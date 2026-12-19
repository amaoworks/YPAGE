import type { ClientSummary, PublicOidc } from "@/lib/portal-types";
import { envTemplate, suggestCallbackUrl } from "@/lib/view";

export type SnippetTab = "env" | "authjs" | "node" | "python" | "proxy";

function shellQuote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export function buildSnippet(tab: SnippetTab, oidc: PublicOidc, client?: ClientSummary, clientSecret?: string): string {
  if (tab === "env") return envTemplate(oidc, { clientId: client?.clientId, clientSecret });
  const issuer = oidc.issuer ?? "https://pass.example.com";
  const clientId = client?.clientId ?? "your-client-id";
  const authMethod = client?.tokenEndpointAuthMethod ?? "client_secret_post";
  const quote = JSON.stringify;
  if (tab === "authjs") {
    return `// NextAuth v5 · providers 数组中的配置，默认回调 /api/auth/callback/ypass
{
  id: "ypass",
  name: ${quote(oidc.brandName)},
  type: "oidc",
  issuer: ${quote(issuer)},
  clientId: process.env.OIDC_CLIENT_ID,
  clientSecret: process.env.OIDC_CLIENT_SECRET,
  authorization: { params: { scope: ${quote(oidc.scope)} } },
  client: { token_endpoint_auth_method: ${quote(authMethod)} },
}`;
  }
  if (tab === "node") {
    const authFn = authMethod === "client_secret_basic" ? "ClientSecretBasic" : "ClientSecretPost";
    return `// Node.js ESM · openid-client v6 服务发现
import * as client from "openid-client";

const secret = process.env.OIDC_CLIENT_SECRET;
if (!secret) throw new Error("请设置 OIDC_CLIENT_SECRET");
const config = await client.discovery(
  new URL(${quote(issuer)}),
  ${quote(clientId)},
  { client_secret: secret },
  client.${authFn}(secret),
);`;
  }
  if (tab === "python") {
    return `# FastAPI · Authlib 客户端注册片段
import os
from authlib.integrations.starlette_client import OAuth

oauth = OAuth()
oauth.register(
    name="ypass",
    server_metadata_url=${quote(issuer + "/.well-known/openid-configuration")},
    client_id=${quote(clientId)},
    client_secret=os.environ["OIDC_CLIENT_SECRET"],
    client_kwargs={
        "scope": ${quote(oidc.scope)},
        "token_endpoint_auth_method": ${quote(authMethod)},
        "code_challenge_method": "S256",
    },
)`;
  }
  const callback = client?.redirectUris.find((uri) => new URL(uri).pathname === "/oauth2/callback") ??
    suggestCallbackUrl(client?.redirectUris[0] ?? "https://app.example.com", "proxy");
  return `# 先登记以下回调并选 client_secret_basic，设置 OIDC_CLIENT_SECRET。
# 单独生成并持久保存 OAUTH2_PROXY_COOKIE_SECRET（openssl rand -base64 32）。
# 替换邮箱域和上游地址。YPASS 不声明 email_verified，部署前核对邮箱策略。
export OAUTH2_PROXY_CLIENT_SECRET="\${OIDC_CLIENT_SECRET:?}"
: "\${OAUTH2_PROXY_COOKIE_SECRET:?}"
export OAUTH2_PROXY_COOKIE_SECRET
oauth2-proxy \\
  --provider=oidc \\
  --oidc-issuer-url=${shellQuote(issuer)} \\
  --client-id=${shellQuote(clientId)} \\
  --redirect-url=${shellQuote(callback)} \\
  --scope=${shellQuote(oidc.scope)} \\
  --email-domain=example.com \\
  --upstream=http://127.0.0.1:8080/ \\
  --code-challenge-method=S256`;
}
