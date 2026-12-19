# YPAGE 架构与后端设计文档

## 1. 整体架构

YPAGE 在一个容器里运行 Next.js Standalone 和内置的 YPASS。SQLite 保存导航、账号、客户端、OIDC 会话与签名密钥。默认一个 HTTPS 域名，也可以为 YPASS 配置独立域名。

```text
浏览器 ── HTTPS ──► Nginx ──► Next.js (发布宿主机 127.0.0.1:3000)
                                 ├── 门户、登录与授权页面
                                 └── 协议请求 ──► oidc-provider (容器内 127.0.0.1:3001)
                                      两者共享 SQLite (/app/data/ypage.db)
```

### 跨主域名免密登录流转

1. 用户访问 `https://home.domain-b.com`，`src/proxy.ts` 检测到无有效 `ypage_session` Cookie，302 跳转至 `/api/auth/login?next=/`。
2. `/api/auth/login` 通过 `openid-client` 发起标准 **OIDC Authorization Code + PKCE (`S256`) + `state` + `nonce`** 流程，默认跳转到同域名的 `/authorize`。
3. 用户在 YPASS 完成登录，浏览器获得 Issuer 域名的会话 Cookie。YPAGE 自动获得自身客户端授权并回跳 `/api/auth/callback`。
4. YPAGE 服务端换取 Token、校验 ID Token 并签发 `HttpOnly + Secure + SameSite=Lax` 的 `ypage_session` JWT Cookie，重定向回主页。
5. 用户点击主页卡片跳转到其他主域名项目 `https://app.domain-c.com`。该项目发起 OIDC 登录时，浏览器会在跳转至 Issuer 时携带 YPASS 会话 Cookie。该项目首次接入时需确认授权，之后可静默回跳。

## 2. 全站强鉴权与安全策略

- **页面路径**：`/`、`/admin`、`/oidc` 全部受 `src/proxy.ts` 与服务端 `getCurrentSession()` 双重保护，未登录一律 302 跳转至 OIDC 登录，不暴露任何卡片信息。
- **初始化与缓存**：首次部署通过 `/setup` 和 `POST /api/setup` 创建唯一管理员。`GET /api/setup/status` 返回认证服务就绪状态。初始化完成后会在内存中缓存 `installation` 记录（启动时修改公开域名或首次写入后失效），避免每个请求重复查询 SQLite。
- **账号管理**：`/api/directory` 下的账号、用户组与成员管理只接受初始化管理员的会话，初始化管理员账号受删除保护。重置密码或删除用户会撤销该用户的会话与授权。
- **应用分配**按账号的实时用户组过滤卡片、搜索数据和健康状态。目录编辑权限独立于用户组。绑定的 OIDC 客户端在授权、续期和用户信息接口上检查同一访问范围。删除卡片或解绑时，客户端保留已经设置的访问范围。
- **API 路径**：除初始化、就绪状态、`/api/health`、公开 OIDC 协议端点、登录、回调和登出外，所有 `/api/*` 均通过中间件与路由层 `requireApiAuth()` 双重拦截，未登录返回 `401 Unauthorized`（前端统一自动跳转重新登录）。
- **响应安全头**：`next.config.ts` 全局设置 `X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy` 和 `Permissions-Policy`；`/api/favicon` 额外附加沙箱 CSP（`default-src 'none'; sandbox`）。
- **本地开发便捷模式**：仅当 `NODE_ENV !== "production"` 且 `DEV_AUTH_BYPASS=true` 时允许跳过 OIDC 调试界面；生产环境会忽略该开关。

## 3. SQLite 数据模型 (`src/lib/db/index.ts`)

数据文件默认挂载于 `/app/data/ypage.db`，开启 WAL 模式与外键约束，当前版本为 `PRAGMA user_version = 7`。接受空库和版本 4、5、6、7，完整备份和升级前演练见[运维指南](operations.md)。

- `catalog_version` 记录成功导入的次数，`catalog_creates` 按账号和请求键记录 24 小时内的创建结果 ID。
- `groups`：导航分组（`id`, `name`, `description`, `icon`, `sort_order`, `created_at`, `updated_at`）
- `apps` 保存项目卡片、绑定的 OIDC 客户端及允许访问的用户组。一张卡片绑定一个客户端，一个客户端最多绑定一张卡片。
- `settings`：站点全局配置键值对（`siteTitle`, `siteSubtitle`, `passBrandName`, `defaultTheme`, `showHealthStatus`, `healthCheckIntervalSec`）
- `installation`：一体化托管模式的单例安装配置（`id = 1`, `site`, `issuer`, `owner`, `clientSecret`, `sessionSecret`, `ready`）
- `users` 保存用户标识、用户名、邮箱、scrypt 密码哈希、账号状态和目录编辑权限。
- `directory_groups`、`directory_group_members`：认证目录的用户组与成员关系。升级时迁移原有账号的组数据。
- `oidc_clients` 保存客户端密钥、回调地址、认证方式、授权确认设置、访问范围和首次成功换令牌的时间。
- `portal_preferences` 按登录账号的 `sub` 保存置顶卡片和默认打开的导航分组。
- `oidc_payloads`：会话、交互、授权码、令牌及授权记录，定期清理过期条目。
- `oidc_keys`：持久化 RS256 和 ES256 签名密钥，JWKS 端点只发布公钥。

首次启动空库时只写入默认站点设置，目录保持空白，等待用户自行新增分组与项目。

## 4. 后端 REST API 一览

下表中站点管理员指托管模式的初始化管理员，或外部模式中 `sub` 与 `OIDC_ADMIN_SUB` 完全相同的用户。外部模式未指定该变量时所有登录者只读。管理本地认证目录、客户端、绑定与分配仅限托管模式的初始化管理员。

| 方法与路径 | 说明 | 鉴权 |
| :--- | :--- | :--- |
| `GET /api/health` | Docker 容器健康检查（探测 SQLite 连通性） | 公开 |
| `POST /api/setup` | 首次网页初始化，成功后关闭 | 初始化窗口期 |
| `GET /api/setup/status` | 查询是否已初始化 | 公开 |
| `GET /api/auth/login` | 发起 OIDC PKCE 登录跳转 | 公开 |
| `GET /api/auth/callback` | OIDC 回调换取 Token 并签发 Session Cookie | 公开 |
| `GET / POST /api/auth/logout` | 清除本地 Session 并返回/跳转至 YPASS 登出 | 公开 |
| `GET /api/auth/me` | 当前登录用户信息 + YPASS 公开接入配置 | 需登录 |
| `GET /api/dashboard` | 一次性返回主页所需数据（用户、配置、分组及卡片、OIDC 速查） | 需登录 |
| `GET / POST /api/groups` | 列出 / 新增分组 | 已登录用户可读，目录编辑者可写 |
| `PATCH / DELETE /api/groups/:id` | 更新 / 删除分组（级联删除下属卡片） | 目录编辑者 |
| `PUT /api/groups/reorder` | 批量更新分组排序 | 目录编辑者 |
| `GET / POST /api/apps` | 列出可访问项目（支持 `?groupId=`）/ 新增项目卡片 | 已登录用户可读，目录编辑者可写 |
| `PATCH / DELETE /api/apps/:id` | 更新 / 删除项目卡片 | 目录编辑者，绑定和分配由初始化管理员操作 |
| `PUT /api/apps/reorder` | 批量更新卡片排序与跨分组拖拽移动 | 目录编辑者 |
| `GET / PATCH /api/settings` | 读取 / 更新站点全局设置 | 已登录用户可读，站点管理员可写 |
| `PATCH /api/preferences` | 保存当前账号的一项偏好 | 需登录 |
| `GET /api/status` | 并发探测已开启健康检查的服务在线状态（`healthCheckIntervalSec` 控制 TTL，默认 30 秒，`?force=true` 强刷） | 需登录 |
| `GET /api/favicon?url=...` | 轻量服务端 Favicon 代理与 SVG 兜底 | 需登录 |
| `GET /api/meta?url=...` | 轻量服务端网页标题与描述识别 | 目录编辑者 |
| `GET /api/backup/export` | 导出导航 JSON 快照（分组、卡片、设置） | 站点管理员 |
| `POST /api/backup/import` | Zod 校验后事务导入 JSON 备份（支持 `replace` / `merge` 模式） | 站点管理员 |
| `GET / POST /api/directory/users` | 列出登录账号和用户组 / 创建登录账号 | 仅初始化管理员 |
| `PATCH / DELETE /api/directory/users/:username` | 重置账号密码 / 删除非管理员账号 | 仅初始化管理员 |
| `PUT /api/directory/users/:username/groups` | 更新账号所在的用户组 | 仅初始化管理员 |
| `PUT /api/directory/users/:username/catalog-role` | 配置账号的 `canEditCatalog` 权限 | 仅初始化管理员 |
| `POST /api/directory/groups` | 创建用户组 | 仅初始化管理员 |
| `PATCH / DELETE /api/directory/groups/:id` | 重命名 / 删除用户组 | 仅初始化管理员 |
| `GET / POST /api/oidc/clients` | 列出 / 注册 OIDC 客户端 | 仅初始化管理员 |
| `PUT / DELETE /api/oidc/clients/:id` | 更新 / 删除 OIDC 客户端 | 仅初始化管理员 |
| `GET / POST /api/oidc/clients/:id/secret` | 按需查看单个密钥 / 轮换客户端密钥并撤销现有授权 | 仅初始化管理员 |

## 5. API 请求与响应

下表给出成功响应的外层结构和部分字段。示例中的 ID 与密钥均为占位值。创建返回 201，读取和更新通常返回 200，204 没有响应体。

| 接口 | 最小示例或返回类型 |
| --- | --- |
| GET health、setup/status、POST setup | `{"status":"ok"}`、`{"ready":true}`、`{"site":"https://home.example.org"}` |
| GET auth/login、auth/callback、auth/logout | 成功 302。浏览器登录失败显示重试页，JSON 客户端收到错误对象 |
| POST auth/logout、GET auth/me | `{"logoutUrl":"https://pass.example.org/logout?client_id=ypage"}`、`{"user":{"sub":"…"},"oidc":{"issuer":"…"}}` |
| GET dashboard | `{"generation":0,"groups":[],"access":{"canManageSite":true},"settings":{},"preferences":{},"user":{},"oidc":{},"connectionOptions":null}` |
| GET groups、apps 及 PUT 两种 reorder | `[]` 或包含分组或项目记录的数组 |
| POST groups、apps 及 PATCH 相应记录 | `{"id":"…","name":"工具"}`，单条记录，DELETE 返回 204 |
| GET / PATCH settings、PATCH preferences | `{"siteTitle":"YPAGE"}`、`{"pinnedIds":[],"defaultGroupId":null}` |
| GET status、meta、favicon | `{"enabled":true,"intervalSec":30,"statuses":[]}`、`{"title":"文档","description":""}`、图标二进制 |
| GET directory/users | `{"users":[{"username":"demo","groupIds":[]}],"groups":[]}` |
| POST directory/users、PATCH directory/users/:username | `{"username":"demo"}`，成员和角色 PUT、账号 DELETE 返回 204 |
| POST directory/groups、PATCH directory/groups/:id | `{"group":{"id":"…","name":"研发"}}`，DELETE 返回 204 |
| GET oidc/clients | `{"clients":[]}` |
| POST oidc/clients、PUT oidc/clients/:id、POST oidc/clients/:id/secret | `{"client":{"clientId":"app_…","name":"文档"}}`，DELETE 返回 204 |
| GET oidc/clients/:id/secret | `{"clientSecret":"…"}`，仅此接口返回单个明文密钥，禁止缓存 |
| GET backup/export、POST backup/import | `{"version":1,"exportedAt":"…","groups":[],"apps":[],"settings":{}}`、`{"mode":"merge","groups":0,"apps":0}` |

- JSON 写入请求使用 `Content-Type: application/json`。错误响应统一为中文 `{ "error": { "code": "...", "message": "..." } }`，字段校验错误还包含 `details`。
- 新建分组只需 `name`。新建项目需 `groupId`、`name`、`url`。字段名使用 camelCase，支持 `favicon`、`lucide`、`image` 和 `emoji` 四种 `iconType`。
- 管理页移动一条记录时，使用 `{ "items": [{ "id": "...", "beforeId": "..." }] }` 指定目标邻项，`beforeId: null` 表示末尾。跨组移动同时指定 `groupId`。批量重排仍支持 `{ "items": [{ "id": "...", "sortOrder": 0 }] }`，按目标分组中的零基位置排序。
- 删除空分组时，管理页调用 `DELETE /api/groups/:id?onlyIfEmpty=true`。如果提交时分组已有项目，服务端保留分组并返回 `409`。非空分组必须向 `DELETE /api/groups/:id` 提交 JSON `{"appIds":["确认时的项目 UUID"]}`，未提交按空清单处理。服务端在删除事务内核对成员集合，变化返回 409，需刷新后重新确认。延时删除项目或分组必须带上操作发起时 dashboard 的 `?generation=0`（使用实际值），恢复后旧版本会得到 409。
- 新建分组或项目时可提交 `Idempotency-Key` 请求头，值为每份草稿单独生成的 UUID。24 小时内同一账号重试相同内容会返回已有记录，改变内容返回 409。项目 `aliases` 为最多 240 字符的搜索别名。
- `/api/dashboard` 返回站点设置、可访问的卡片、OIDC 公开信息、当前账号的权限和个人偏好。初始化管理员也会收到用户组选项和客户端摘要。`/api/auth/me` 返回 `{ user, oidc }`。
- 新增或编辑项目时，初始化管理员可用 `oidcClientId` 绑定已有客户端，或用 `newOidcClient` 在同一事务创建并绑定客户端。`allowedGroupIds: null` 允许所有登录账号，数组允许所列用户组和初始化管理员，空数组仅允许初始化管理员。
- `PATCH /api/preferences` 接受 `{ appId, pinned }`、`{ defaultGroupId }` 或 `{ importPinnedIds }`，返回当前账号可用的置顶项和默认分组。
- `/api/status` 返回 `{ enabled, intervalSec, statuses }`。每条状态包含 `appId`、`status`、`httpStatus`、`latencyMs` 和 `checkedAt`。探测优先使用 `HEAD`，收到 `405` 或 `501` 时改用 `GET`。
- 导出和原样导入上限为 5 MiB。超限请备份整个数据卷。先向 `POST /api/backup/import?mode=replace&preview=true` 提交文件，得到 `{"token":"…","groups":{"added":0,"updated":0,"removed":0},"apps":{},"settings":[],"warnings":[],"bindings":[],"permissions":[],"widened":[]}`。核对后去掉 `preview=true`，原样重发并带请求头 `X-Import-Preview: <token>`。若 widened 非空，单独确认后再加 `X-Allow-Wider-Access: true`。数据变化或未确认会返回 409。
- `replace` 清空并重建分组、项目和设置，必须先预览。`merge` 可采用相同预览流程，也兼容直接导入。按 UUID 新增或更新，保留现有设置、绑定及访问范围。新卡片若与目标客户端权限冲突或绑定已被占用，跳过绑定。旧式请求体 `{"mode":"merge","backup":{}}` 仍支持，覆盖同样需要预览令牌。
- 导入旧版快照时，已有卡片保留快照未描述的绑定与访问范围。跨实例恢复时，只能绑定目标实例中已有的客户端。找不到的用户组会从允许列表移除，空列表仍只允许初始化管理员。
- `GET /api/auth/logout` 清除 YPAGE 会话并跳转至 YPASS 的 `/logout` 确认页。`POST /api/auth/logout` 清除 YPAGE 会话并返回 `{ logoutUrl }`，供客户端导航至确认页。

健康探测、网页标题识别与 Favicon 请求由 YPAGE 服务端直接发起，可直接访问容器网络可达的公网、局域网和 Tailscale 服务。Favicon 代理返回识别出的图标（含 SVG 与常见位图）或内置兜底 SVG。
