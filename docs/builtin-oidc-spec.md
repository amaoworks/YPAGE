# YPAGE 内置 OIDC（YPASS）设计规范

> 本文档对应当前**单容器、单数据卷**的内置 OIDC 实现。部署与接入步骤见 [README](../README.md) 和 [接入指南](./oidc-integration-guide.md)。

## 1. 架构概览

```mermaid
flowchart LR
  C["浏览器 / 业务应用"] -- "HTTPS（反代转发）" --> N["Next.js 页面与 API（:3000）"]
  N -. "proxy.ts 改写 OIDC 端点与交互 POST" .-> P["oidc-provider（127.0.0.1:3001）"]
  N --> D[("SQLite：导航、用户、客户端、令牌、密钥")]
  P --> D
```

[docker-compose.yml](../docker-compose.yml) 仅运行单个 `ypage` 服务并挂载单个 `ypage-data` 数据卷。

## 2. 技术选型

- **OIDC Provider**：[`oidc-provider`](https://github.com/panva/node-oidc-provider) v9（OpenID 官方认证，与项目已用的 `openid-client` / `jose` 同源），在 [next.config.ts](../next.config.ts) 中加入 `serverExternalPackages`。
- **同进程内部端口**：在 [instrumentation.ts](../src/instrumentation.ts)（`NEXT_RUNTIME === "nodejs"`）中通过 [startOidcServer()](../src/lib/oidc/provider.ts#L194-L239) 启动监听 `127.0.0.1:3001` 的 HTTP 服务，使用 `globalThis` 防止重复启动；不修改 Next.js standalone 的启动入口。
- **路由分发**：[proxy.ts](../src/proxy.ts#L19-L26) 在 `host` 匹配 `issuer` 时，将 [paths.ts](../src/lib/oidc/paths.ts) 中定义的 OIDC 协议端点以及 `POST /interaction/[uid]` 改写到 `http://127.0.0.1:3001`；`GET /interaction/[uid]` 仍由 Next.js 页面渲染。

## 3. 数据模型（SQLite）

定义于 [src/lib/db/index.ts](../src/lib/db/index.ts)，所有认证与业务数据共用一个 SQLite 文件（WAL 模式、`PRAGMA user_version = 8`）：

| 表 | 关键字段与用途 |
|---|---|
| `installation` | `site, issuer, owner, clientSecret, sessionSecret, ready`。单行安装记录，`ready` 固定为 `1` |
| `users` | `id(UUID), username(UNIQUE), email, password_hash(scrypt), disabled, can_edit_catalog, created_at`。`id` 即 OIDC 的 `sub` |
| `directory_groups` / `directory_group_members` | 用户组名称及账号成员关系。`groups` 声明使用用户组名称 |
| `oidc_clients` | `client_id(app_<hex>), client_secret, name, redirect_uris(JSON), post_logout_redirect_uris(JSON), token_endpoint_auth_method, skip_consent, verified_at, allowed_group_ids(JSON), created_at`。provider 每次请求实时读取，注册/编辑/删除立即生效 |
| `oidc_payloads` | `type, id, payload(JSON), grant_id, uid, user_code, client_id, account_id, portal_sid, expires_at, consumed_at`。存储 Session、Interaction、AuthorizationCode、RefreshToken、Grant 等，每分钟定时清理过期记录 |
| `oidc_keys` | `kid, jwk, created_at, retired_at`。首次加载时自动生成 2048 位 RS256 与 P-256 ES256 签名密钥（[keys.ts](../src/lib/oidc/keys.ts)） |

实现细节：
- [SqliteAdapter](../src/lib/oidc/adapter.ts) 在写入时校验 `client_id` 存在、`account_id` 未被禁用、`grant_id` 有效；`consume()` 使用带 `consumed_at IS NULL` 条件的原子 `UPDATE` 防止授权码重放。
- `ypage` 内置客户端不落 `oidc_clients` 表，由 [clientMetadata()](../src/lib/oidc/clients.ts#L139-L164) 基于 `installation` 动态组装（强制 `skipConsent`）。
- 客户端密钥需要明文存储以支持 `client_secret_post` / `client_secret_basic` 验证，仅初始化管理员可在 `/oidc` 查看和复制。

## 4. Provider 配置与端点

配置位于 [src/lib/oidc/provider.ts](../src/lib/oidc/provider.ts#L94-L185)：

- **协议约束**：仅开启 `response_types: ["code"]`，支持 PKCE（客户端携带时严格校验，也兼容不发 PKCE 的服务端机密客户端），支持 `client_secret_post`（默认）和 `client_secret_basic`，`conformIdTokenClaims: false` 以便直接从 ID Token 读取已授权的用户声明。
- **Scope 与 Claims**：`openid`、`profile`（`name`、`preferred_username`）、`email`、`groups`、`offline_access`。
- **端点路径**（定义于 [paths.ts](../src/lib/oidc/paths.ts)）：
  - `/.well-known/openid-configuration`、`/.well-known/jwks.json`
  - `/authorize`（及 `/authorize/[uid]` 恢复路径）
  - `/api/oidc/token`、`/api/oidc/userinfo`、`/api/oidc/revocation`
  - `/logout`（及 `/logout/confirm`、`/logout/success`）
- **Cookie 与代理**：`provider.proxy = true`，分发层根据 `installation.issuer` 写入 `x-forwarded-proto` 与 `x-forwarded-host`；Cookie 均启用 `signed`、`httpOnly`、`sameSite: "lax"`、`secure: true`。
- **TTL**：Interaction 5 分钟，AuthorizationCode 60 秒，AccessToken / IdToken 1 小时，Session / Grant / RefreshToken 30 天。
- **跳过授权确认与访问控制**：`loadExistingGrant` 与 `findAccount` 检查客户端 `allowed_group_ids` 访问范围，对 `ypage` 及开启 `skip_consent` 的客户端自动创建或补充 Grant；授权码首次成功换取令牌时记录 `verified_at`。
- **登出与错误页主题同步**：`/logout` 确认页、登出完成页及 OIDC 错误页读取 `ypage-theme` Cookie（回退至站点 `defaultTheme`）与 `passBrandName`，与门户共用同一套浅/深主题配色。

## 5. 登录与授权确认

登录与授权页复用 `oidc-provider` 原生的签名交互 Cookie 校验机制：

1. **页面渲染（`GET /interaction/[uid]`）**：[src/app/interaction/[uid]/page.tsx](../src/app/interaction/%5Buid%5D/page.tsx) 在服务端带上浏览器 Cookie 请求内部监听器的 `GET /interaction/[uid]`，由 [handleInteraction()](../src/lib/oidc/interaction.ts#L58-L146) 调用 `provider.interactionDetails(req, res)` 校验 Cookie 与客户端后返回 JSON，再渲染登录或授权确认表单。
2. 浏览器将表单提交到认证域名的 `POST /interaction/[uid]`，服务端校验来源并调用 `provider.interactionResult()` 保存结果，随后直接返回 `303` 重定向恢复授权流程并跳回业务应用的回调地址。
   授权确认页显示当前账号及应用名称、当前回调地址的域名和 favicon。图标请求复用同一交互的 Cookie 校验。
3. **基础防护**：
   - 拒绝跨站提交（`Sec-Fetch-Site === "cross-site"` 或 `Origin` 不匹配 `issuer`）；
   - 限制表单体积（8 KiB）与 `application/x-www-form-urlencoded`；
   - 密码验证（[directory.ts](../src/lib/directory.ts#L35-L67)）使用 `scrypt`（`N=32768, r=8, p=1`）+ `timingSafeEqual`；
   - 按用户名做轻量失败节流（5 分钟内连续失败 10 次触发临时限流，登录成功即清零），不依赖反代的 `X-Forwarded-For` 配置。

## 6. YPAGE 自身登录与会话联动

- YPAGE 继续作为自己的 OIDC 客户端，[oidc.ts](../src/lib/auth/oidc.ts#L16-L21) 的 `internalFetch` 将服务端请求发往 `http://127.0.0.1:3001`（`redirect: "error"`），并在授权请求中通过 `claims` 申请 ID Token 中的 `sid`。
- [session.ts](../src/lib/auth/session.ts#L80-L86) 在每次校验门户会话 Cookie 时，额外查询 `oidc_payloads`（`portal_sid`）并关联 `users.disabled = 0`。因此当用户在 YPASS 登出、管理员重置密码或删除/禁用账号时，YPAGE 的门户会话会**立即失效**。
- 退出登录（[logout/route.ts](../src/app/api/auth/logout/route.ts)）在清除门户 Cookie 后跳转至 `/logout?client_id=ypage` 结束 SSO 会话。

## 7. 客户端管理（`/oidc`）

- 仅初始化管理员（`isDirectoryOwner`）可调用以下接口：
  - `GET /api/oidc/clients`、`POST /api/oidc/clients`
  - `PUT /api/oidc/clients/[id]`、`DELETE /api/oidc/clients/[id]`
  - `GET /api/oidc/clients/[id]/secret`（管理员主动查看或复制时读取单个密钥，其他客户端管理响应不含密钥）
  - `POST /api/oidc/clients/[id]/secret`（轮换密钥）
- [src/lib/oidc/clients.ts](../src/lib/oidc/clients.ts) 负责校验回调地址（支持 HTTP 与 HTTPS，含局域网与 Tailscale 服务，禁止片段、凭据、空格与反斜杠），生成 `app_<24位hex>` 与 32 字节随机密钥；轮换密钥、删除客户端或关闭 `skipConsent` 时立即撤销该客户端的全部 `oidc_payloads`。
- `/oidc` 页面（[oidc-view.tsx](../src/components/oidc-view.tsx)）支持从已有导航应用预填名称和回调路径；管理员可随时在列表中查看和复制接入凭据与环境变量模板。

## 8. 已知边界与后续方向

- **双因素认证（TOTP）**：当前未内置 TOTP，如需二步验证可在 `/interaction/[uid]` 登录流程与 `users` 表基础上扩展。
- **签名密钥轮换**：`oidc_keys` 已预留 `retired_at` 字段，后续可增加密钥轮换命令或管理入口，在旧密钥保留验证窗口期后淘汰。
- **域名更换**：通过 `YPAGE_PUBLIC_URL=https://new.example.com` 启动时，[applyConfiguredPublicUrl()](../src/lib/public-url.ts) 会更新 `site` 与 `issuer` 并清空所有 `oidc_payloads`，已注册客户端与用户保留。
