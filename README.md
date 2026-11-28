# YPAGE & YPAGE PASS

个人自开发、自部署项目统一导航主页（**YPAGE**）与基于 [Tinyauth v5](https://github.com/tinyauthapp/tinyauth) 的统一 OIDC 认证中心（**YPAGE PASS**）。

## 核心特性

- **全站强登录保护**：未登录访问页面会启动 YPAGE PASS 登录，受保护的 API 返回 `401`（前端自动重定向重新登录）。
- **跨主域名免密 SSO**：基于 OIDC Authorization Code + PKCE。YPAGE 和业务项目可部署在不同主域名下并复用 YPAGE PASS 登录会话。首次接入各客户端时需要确认授权。
- **单镜像一体化部署**：Next.js (App Router Standalone) + SQLite，与 Tinyauth、LLDAP 通过 `docker-compose.yml` 一键编排。
- **高效导航体验**：自适应 Bento 玻璃卡片、常用/置顶卡片、`1–9` 快捷键直达、`⌘K / Ctrl+K` 拼音（全拼与首字母）命令搜索、三态主题切换（跟随系统/浅色/深色）与移动端折叠导航。
- **内置管理与运维工具**：分标签页管理中心（导航内容、站点设置、用户管理、备份恢复），支持乐观更新拖拽排序、单卡撤销删除、网页标题自动识别、服务在线状态探测、Favicon 自动解析、LLDAP 用户列表/密码重置/移除、JSON 导入导出备份与 YPAGE PASS OIDC 接入速查。

登录后访问 `/` 进入自适应的玻璃卡片目录，`/admin` 管理分组、项目、站点设置、登录用户和 JSON 备份，`/oidc` 提供 YPAGE PASS 接入参数。

## 快速部署

使用 Docker Compose 2.23.1 或更新版本，在项目目录运行：

```bash
docker compose up -d
```

首次启动会构建 YPAGE、启动 LLDAP，并让 Tinyauth 等待网页初始化。Compose 只绑定 `127.0.0.1:3000`。YPAGE 在同一个域名下转发 Tinyauth 的登录和 OIDC 请求，Tinyauth 与 LLDAP 通过 Compose 内网通信。

1. 在现有反向代理中，用一个 HTTPS 域名转发到 `http://127.0.0.1:3000`。这个域名同时作为 YPAGE 站点地址和 OIDC Issuer。[Nginx 模板](deploy/nginx/ypage.example.conf)
2. 在服务器本机打开 **http://localhost:3000**，填写站点的 HTTPS 地址和第一个管理员账号，点击「完成初始化」。远程服务器可用 `ssh -L 3000:127.0.0.1:3000 user@server` 从自己的电脑访问初始化页。也可在首次启动前设置私密的 `YPAGE_SETUP_TOKEN`，直接从 YPAGE 的 HTTPS 域名初始化。
3. 初始化会生成 OIDC 客户端密钥和会话密钥。PASS 就绪后，页面会跳转到 YPAGE 的 HTTPS 地址，使用刚创建的账号登录并确认授权。初始化入口会在成功后关闭。
4. 管理员访问 **/admin → 用户管理** 查看账号列表、新增用户、重置密码或移除成员。新用户可立即登录，同一账号也可用于已接入 PASS 的应用。登录用户沿用原有的导航内容管理权限。

**端口和持久化**。可用 Compose 的 `.env` 设置 `YPAGE_PORT`，并将反代指向该端口。普通重启和 `docker compose down` 后再次 `up -d` 均保留账号、域名配置和密钥。迁移时一起备份所有命名卷，后台 JSON 导出仅包含导航数据。`docker compose down -v` 会删除数据卷。

**更换公开域名**。先让反代把新域名指到现有本机端口，再传一次新 HTTPS 地址：

```bash
YPAGE_PUBLIC_URL=https://new.example.com docker compose up -d
```

若正在从旧版升级，首次执行时加上 `--build`。YPAGE 会把新域名保存为站点地址和 OIDC Issuer，并更新自身的 OIDC 回调。账号、导航数据、密钥以及已登记的其他客户端会保留。之后可直接运行 `docker compose up -d`。用户需要重新登录，已接入 SSO 的其他应用需要更新 Issuer。

**升级已有的双域名实例**。保留初始化时保存的站点和认证域名，将两个域名都转发到 YPAGE 的本机端口（默认 `3000`）。YPAGE 按域名把认证请求转发给 Tinyauth。使用旧版本机 HTTPS 容器的实例，启动时可加 `--remove-orphans` 清理旧容器。[独立认证域名配置示例](deploy/nginx/pass.example.conf)

**已有安装**：旧版静态账号配置仍可用 `docker compose -f docker-compose.legacy.yml up -d` 运行，请保留原 Compose 项目名、环境变量、配置文件与数据卷。静态账号的 bcrypt 哈希不会自动迁入 LLDAP。要试用新的账号管理，请使用不同的 Compose 项目名、端口和全新卷，再通过 JSON 导入导航数据。

## 本地开发

使用 Node.js 24 和 pnpm 10。开启本地开发身份后即可直接测试 API。

```bash
pnpm install
DEV_AUTH_BYPASS=true pnpm dev
curl http://localhost:3000/api/dashboard
```

本地 SQLite 默认位于 `data/ypage.db`。使用 `YPAGE_DB_PATH` 可切换数据库文件。调试局域网服务探测时，在环境变量 `PROBE_ALLOWED_PRIVATE_HOSTS` 中以逗号分隔允许访问的 `主机名[:端口]` 或 `IP[:端口]`。

## 发布镜像

在 GitHub 上**发布 Release** 时才会构建镜像并推到 `ghcr.io/amaoworks/ypage`，标签与 Release 的 tag 相同。正式版额外打上 `latest`。只推送 git tag，或只保存 Release 草稿，都不会打包。预发布在点击发布后也会打包，但不会更新 `latest`。

## 相关文档

- 需求与总规范：[docs/spec.md](./docs/spec.md)
- 前端视觉设计规范（Bento Frosted）：[docs/ui-design-spec.md](./docs/ui-design-spec.md)
- 架构与 API 设计：[docs/architecture.md](./docs/architecture.md)
- 自开发项目接入 YPAGE PASS 指南：[docs/oidc-integration-guide.md](./docs/oidc-integration-guide.md)
- 前端风格原型：[docs/mockups/style-2-bento-frosted.html](./docs/mockups/style-2-bento-frosted.html)（早期归档见 [docs/archive/mockups/](./docs/archive/mockups/)）
