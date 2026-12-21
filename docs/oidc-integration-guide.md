# 业务应用接入 YPASS

## 注册并核对回调

用初始化管理员账号打开「接入」→「注册客户端」，选择已有项目或独立注册。也可在项目编辑窗口选择「新建并绑定客户端」。选择「接入框架」后核对完整回调，按回车或「添加」登记多个地址。建议值基于应用源地址，子路径部署、自定义 basePath 和反向代理可能改变实际路径。协议、域名、端口、路径、查询参数和尾斜杠必须与业务应用发送的 `redirect_uri` 完全一致。推荐使用 HTTPS。

| 接入方式 | 应用地址为 `https://app.example.org` 时的常用回调 | 令牌端点验证方式 |
| --- | --- | --- |
| Auth.js / NextAuth v5，提供方 ID 为 `ypass` | `https://app.example.org/api/auth/callback/ypass` | 示例用 `client_secret_post` |
| oauth2-proxy | `https://app.example.org/oauth2/callback` | `client_secret_basic` |
| 通用或自定义 | `https://app.example.org/api/auth/callback` | 按实际客户端配置 |

在「已注册客户端」点击「接入配置」。默认不显示密钥。需要时点「显示密钥」或「复制含密钥的配置」，仅存入业务应用服务端的密钥管理系统或受保护的环境文件。隐藏密钥不会清除剪贴板。轮换密钥或删除客户端会撤销该客户端的授权和令牌。

## 登录流程

从 `<issuer>/.well-known/openid-configuration` 获取端点，核对返回的 Issuer。使用授权码流程和 PKCE S256，按请求保存并验证 state、nonce 与 verifier。默认请求 `openid profile email groups`，用户可能没有邮箱。用 Issuer 和 sub 标识账号。需刷新令牌时再申请 `offline_access` 并带上 `prompt=consent`。如需登出回跳，先登记登出后跳转地址，再使用 Discovery 中的 `end_session_endpoint`。

已有 YPASS 会话时可以直接进入授权确认。受信任的应用可选择「跳过授权确认」。绑定卡片完成首次换令牌后，刷新目录可见「SSO 已验证」。应用仍需校验令牌和处理自己的会话。下面的框架片段只展示服务发现或注册部分。

如果目标应用有可在浏览器直接打开的登录入口，例如 `https://app.example.com/oauth2/start`，可在「编辑项目」中填写「SSO 登录入口」。门户打开该项目时会访问这个入口，由目标应用发起 YPASS 登录并在回调后建立自己的会话。留空时直接打开项目网址。

### Node.js ESM 和 openid-client v6

安装 `openid-client@6`。在服务端设置环境变量后，使用 Node.js 24 运行以下 `.mjs` 文件。完整门户流程见 [oidc.ts](../src/lib/auth/oidc.ts)。

```js
import * as client from "openid-client";

const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET } = process.env;
if (!OIDC_ISSUER || !OIDC_CLIENT_ID || !OIDC_CLIENT_SECRET) {
  throw new Error("请先配置 OIDC 环境变量");
}
const config = await client.discovery(
  new URL(OIDC_ISSUER),
  OIDC_CLIENT_ID,
  { client_secret: OIDC_CLIENT_SECRET },
  client.ClientSecretPost(OIDC_CLIENT_SECRET),
);
console.log(config.serverMetadata().issuer);
```

使用 Basic 时把 `ClientSecretPost` 改为 `ClientSecretBasic`。

### Auth.js / NextAuth v5

将以下对象加入 `providers` 数组。若修改 `id`，请同步更改回调最后一个路径段。

```js
{
  id: "ypass",
  name: "YPASS",
  type: "oidc",
  issuer: process.env.OIDC_ISSUER,
  clientId: process.env.OIDC_CLIENT_ID,
  clientSecret: process.env.OIDC_CLIENT_SECRET,
  authorization: { params: { scope: "openid profile email groups" } },
  client: { token_endpoint_auth_method: "client_secret_post" },
}
```

### FastAPI 和 Authlib

```python
import os
from authlib.integrations.starlette_client import OAuth

oauth = OAuth()
oauth.register(
    name="ypass",
    server_metadata_url=os.environ["OIDC_ISSUER"] + "/.well-known/openid-configuration",
    client_id=os.environ["OIDC_CLIENT_ID"],
    client_secret=os.environ["OIDC_CLIENT_SECRET"],
    client_kwargs={
        "scope": "openid profile email groups",
        "token_endpoint_auth_method": "client_secret_post",
        "code_challenge_method": "S256",
    },
)
```

### oauth2-proxy

先在服务端设置 `OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`。另用 `openssl rand -base64 32` 生成独立 Cookie 密钥并持久保存为 `OAUTH2_PROXY_COOKIE_SECRET`，各实例共用。下例需按环境替换域名与上游地址，让反代将受保护的入口交给代理，并限制直接访问上游。

```sh
export OAUTH2_PROXY_CLIENT_SECRET="${OIDC_CLIENT_SECRET:?}"
: "${OAUTH2_PROXY_COOKIE_SECRET:?}"
export OAUTH2_PROXY_COOKIE_SECRET
oauth2-proxy \
  --provider=oidc \
  --oidc-issuer-url="${OIDC_ISSUER:?}" \
  --client-id="${OIDC_CLIENT_ID:?}" \
  --redirect-url=https://app.example.org/oauth2/callback \
  --scope="openid profile email groups" \
  --email-domain=example.org \
  --upstream=http://127.0.0.1:8080/ \
  --code-challenge-method=S256
```

YPASS 账号邮箱由管理员填写，可为空，当前不签发 `email_verified`。部署前核对账号邮箱归属和所用代理版本的校验要求。若要求显式验证声明，此配置可能拒绝登录。请使用满足该要求的身份源，并在业务应用端校验访问权限。
