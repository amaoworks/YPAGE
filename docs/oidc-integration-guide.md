# 自开发项目接入 YPASS

无论你的自开发项目部署在哪个主域名下（例如 `app.domain-c.com`），只需 2 步即可实现「使用 YPASS 登录」以及从 YPAGE 主页点击免密直达。初始化管理员可以在 `/oidc` 注册客户端并复制凭据。

---

## 注册客户端

用初始化管理员账号打开 `/oidc`，填写应用名称和实际回调地址。回调地址逐行填写（支持 HTTPS 以及局域网 / Tailscale 的 HTTP 地址），登录请求中的地址必须与登记值完全一致。注册后立即生效，管理员可随时在列表中点击「查看凭据」复制配置。

已有 YPASS 登录会话的用户可以直接进入授权确认。受信任的应用可在客户端设置中开启「跳过授权确认」。轮换密钥或删除客户端会撤销该客户端的授权、访问令牌和刷新令牌。

## 配置业务应用

在业务应用的服务端填入 `/oidc` 提供的 Issuer、Client ID、Client Secret 和 Scope。Discovery 为 `<issuer>/.well-known/openid-configuration`。

- 推荐使用 Authorization Code + PKCE `S256`（也兼容仅使用 `client_secret` 的服务端应用），并生成验证 `state` 与 `nonce`。
- 默认客户端认证方式为 `client_secret_post`，可在客户端设置切换为 `client_secret_basic`。
- 默认 Scope 为 `openid profile email groups`。需要刷新令牌时，再申请 `offline_access` 并带上 `prompt=consent`。
- 如需退出时回到业务应用，先登记登出后跳转地址，再向 Discovery 中的 `end_session_endpoint` 发起标准 OIDC 登出。

### 常见技术栈快速示例

#### 1. Next.js / Node.js (`openid-client` v6)
参考本仓库 `src/lib/auth/oidc.ts`：
```ts
import * as client from "openid-client";

const config = await client.discovery(
  new URL(process.env.OIDC_ISSUER!),
  process.env.OIDC_CLIENT_ID!,
  process.env.OIDC_CLIENT_SECRET!,
  client.ClientSecretPost(process.env.OIDC_CLIENT_SECRET!)
);
```

#### 2. Auth.js / NextAuth v5
```ts
{
  id: "ypage-pass",
  name: "YPASS",
  type: "oidc",
  issuer: process.env.OIDC_ISSUER,
  clientId: process.env.OIDC_CLIENT_ID,
  clientSecret: process.env.OIDC_CLIENT_SECRET,
  client: { token_endpoint_auth_method: "client_secret_post" },
}
```

#### 3. Python (FastAPI + Authlib)
```python
oauth.register(
    name="ypage_pass",
    server_metadata_url=f"{OIDC_ISSUER}/.well-known/openid-configuration",
    client_id=OIDC_CLIENT_ID,
    client_secret=OIDC_CLIENT_SECRET,
    client_kwargs={
        "scope": "openid profile email groups",
        "token_endpoint_auth_method": "client_secret_post",
    },
)
```

#### 4. 没有登录功能的静态/老旧小工具（Nginx + `oauth2-proxy`）
无需修改应用代码即可通过 `oauth2-proxy` 接入 YPASS。注册客户端时选择 `client_secret_basic`（推荐同时开启 PKCE）：
- `--provider=oidc`
- `--oidc-issuer-url=https://pass.domain-a.com`
- `--client-id=<clientId>`
- `--client-secret=<clientSecret>`
- `--redirect-url=https://tool.domain-d.com/oauth2/callback`
- `--code-challenge-method=S256`

首次确认授权后，oauth2-proxy 客户端同样可复用 YPASS 的登录会话。
