# YPAGE & YPASS

个人自开发、自部署项目统一导航主页（**YPAGE**）与内置的统一 OIDC 认证中心（**YPASS**）。

<img src="docs/images/desktop.webp" width="71%" alt="桌面目录、分组与项目卡片"> <img src="docs/images/mobile.webp" width="22%" alt="手机上的搜索框和项目列表">

## 添加第一张卡片

完成初始化后，点击「新建分组」并保存，再点击「添加项目」，填写网址、名称和所属分组。可选填搜索别名，例如 `docs wdgl`。向下滚动可设置新窗口、健康检查与单点登录。按 `Ctrl+K` 或 `⌘K` 试搜名称或拼音。下图使用演示账号和示例地址，新安装的目录为空。

<img src="docs/images/first-project.webp" width="49%" alt="添加项目表单"> <img src="docs/images/admin.webp" width="49%" alt="管理中心和导航内容">

## 核心特性

- **全站强登录保护**：未登录访问页面会启动 YPASS 登录，受保护的 API 返回 `401`（前端自动重定向重新登录）。
- **跨主域名免密 SSO**：基于标准 OIDC Authorization Code（支持 PKCE）。YPAGE 和业务项目可部署在不同主域名下并复用 YPASS 登录会话。首次接入各客户端时需要确认授权。
- **单镜像一体化部署**：Next.js、YPASS 和 SQLite 运行在同一个容器，使用一个数据卷。
- **高效导航体验**：居中搜索、日夜山景与自适应卡片、常用/置顶卡片、`1–9` 快捷键直达、`⌘K / Ctrl+K` 拼音（全拼与首字母）命令搜索、三态主题切换（跟随系统/浅色/深色）与移动端折叠导航。
- **零预置自由编排**：首次启动保持空白目录，不预置第三方示例网站；目录页可直接新建分组与项目，管理中心负责排序、站点设置、用户和备份。支持乐观更新拖拽排序、单卡撤销删除、网页标题自动识别、服务在线状态探测、Favicon 自动解析、用户管理、JSON 导入导出备份，以及可立即生效的 OIDC 客户端注册。

登录后访问 `/` 进入自适应导航目录，按需新建分组和项目。`/admin` 管理排序、站点设置、登录用户和 JSON 备份，初始化管理员在 `/oidc` 注册和管理业务应用的 OIDC 客户端。

## 快速部署

**首次安装请先将入口限制在管理员 IP 或 VPN 内。** 第一个完成初始化的访问者将成为管理员。已有实例请在拉取新镜像前按[运维指南](docs/operations.md)备份整个数据卷并演练恢复。本分支支持空库和 SQLite 版本 4–7，启动后迁移至 7。已发布镜像的功能与版本以对应标签为准。

使用 Docker Compose 2.23.1 或更新版本。部署最新正式版时，把 [docker-compose.ghcr.yml](./docker-compose.ghcr.yml) 保存到部署目录，在该目录运行以下命令。以后更新也使用同一条命令，Compose 会拉取 `ghcr.io/amaoworks/ypage:latest`。

```bash
docker compose -f docker-compose.ghcr.yml up -d
```

从源码部署时，在仓库根目录运行 `docker compose up -d --build`。两种方式默认都绑定 `127.0.0.1:3000`。已有部署在同一目录、同一 Compose 项目名下切换时，会复用 `ypage-data` 数据卷。

1. 在现有反向代理中，用一个 HTTPS 地址转发到 `http://127.0.0.1:3000`。这个地址同时作为 YPAGE 站点地址和 OIDC Issuer。请确保反代设置 `Host` 和 `X-Forwarded-Proto`。[Nginx 模板](deploy/nginx/ypage.example.conf)
2. 打开反代后的 HTTPS 地址，填写站点地址和第一个管理员账号，点击「完成初始化」。
3. 初始化会生成 OIDC 客户端密钥和会话密钥。页面会跳转到 YPAGE 的 HTTPS 地址，使用刚创建的账号登录。确认 `/api/setup/status` 返回 `{"ready":true}` 后再开放入口。
4. 管理员访问 **管理 → 用户管理** 可以创建账号、分配用户组和切换目录权限。新成员默认只读，目录编辑者可以维护自己有权查看的卡片。升级前已有账号保留目录编辑权限。已授权 `groups` scope 的应用可读取账号所属的用户组。

**为项目接入 YPASS**。在项目编辑窗口选择已有客户端，或填写业务应用的回调地址并新建客户端。保存后可打开该项目的接入配置，复制环境变量和框架模板。绑定客户端成功完成授权码换令牌后，卡片会显示「SSO 已验证」。

**分配应用**。在同一编辑窗口为应用选择允许访问的用户组。筛选同时作用于目录、搜索和绑定客户端的 YPASS 登录。初始化管理员始终有权查看和配置应用。业务应用负责管理自己已建立的登录会话。

**个人偏好**。在用户菜单设置首页默认分组。默认分组和项目置顶按账号同步，最近访问保存在当前浏览器。旧版置顶可通过「个人偏好」手动导入。

**端口和持久化**。可用部署目录中的 `.env` 设置 `YPAGE_PORT`，并将反代指向该端口。账号、域名配置、客户端和签名密钥都存放在 `ypage-data` 卷，重启或更新容器后仍然保留。后台 JSON 快照上限为 5 MiB，包含导航和设置。合并保留现有站点配置、绑定和权限，覆盖前需预览，放宽权限须单独确认。恢复账号、客户端和签名密钥需要[完整数据卷备份](docs/operations.md)。执行 Compose 的 `down -v` 会删除数据卷。

也可以在 Compose 的 `volumes` 中使用 `./data:/app/data`，将数据库保存在部署目录下。容器启动时会按需修正挂载目录和现有 SQLite 文件的权限，再以 `node` 用户运行 YPAGE。如果通过 Compose 的 `user:` 指定了非 root 用户，数据目录需要事先对该用户可写。

**局域网和 Tailscale 服务**可以直接使用服务的 HTTP 或 HTTPS 地址。在线状态、网页标题和图标（含 SVG 与常见位图）均由容器直接访问获取，无需登记主机、端口或网段；YPASS 客户端回调同样支持局域网与 Tailscale 的 HTTP 地址。使用主机名时，容器需要能解析该名称。

**更换公开域名**。先让反代把新域名指到现有本机端口，再传一次新 HTTPS 地址：

```bash
YPAGE_PUBLIC_URL=https://new.example.com docker compose -f docker-compose.ghcr.yml up -d
```

源码部署使用相同的环境变量，省略 `-f docker-compose.ghcr.yml`。YPAGE 会把新域名保存为站点地址和 OIDC Issuer，并更新自身的 OIDC 回调。账号、导航数据、密钥以及已登记的其他客户端会保留，原 Issuer 的会话与令牌会失效。后续启动可省略 `YPAGE_PUBLIC_URL`。用户需要重新登录，已接入 SSO 的其他应用需要更新 Issuer。

**内置 YPASS 使用独立域名**时，首次部署请留空 `YPAGE_PUBLIC_URL`，在初始化时展开「使用单独的认证域名」。两个域名都反代到同一个本机端口。设置该变量会隐藏此选项，并同时固定站点与 Issuer。[独立认证域名配置示例](deploy/nginx/pass.example.conf)

**手动使用外部 OIDC** 时，不启用托管模式。登录者默认只读，需按 [环境变量示例](.env.example) 设置 `OIDC_ADMIN_SUB` 为指定站点管理员的精确 `sub`。升级已有外部部署时请同时配置。详见[部署场景和排障](docs/operations.md)。

## 本地开发

使用 Node.js 24 和 pnpm 10。开启本地开发身份后即可直接测试 API。

```bash
pnpm install
YPAGE_DB_PATH=data/ypage-dev.db DEV_AUTH_BYPASS=true pnpm dev
curl http://localhost:3000/api/dashboard
```

本地 SQLite 默认位于 `data/ypage.db`。使用 HTTPS 反代并设置 `YPAGE_MANAGED=true` 可调试完整认证流程。使用 `YPAGE_DB_PATH` 可切换数据库文件。

运行 `pnpm typecheck` 和 `pnpm test` 需要 Node.js 24，模板语法检查还使用 Python 3 和 POSIX shell。执行 `pnpm build`、`pnpm exec playwright install chromium --only-shell` 和 `pnpm test:browser` 可用临时 SQLite 库验证生产流程。浏览器测试需要 OpenSSL、本机可用的 3001 端口与 Chromium 系统依赖。

## 发布镜像

在 GitHub 上发布 Release 会触发 **Release image** 工作流，将镜像推到 `ghcr.io/amaoworks/ypage`。工作流成功后，正式版的版本标签和 `latest` 指向同一镜像，预发布只使用版本标签。如果最新正式版缺少镜像，可在 GitHub Actions 中打开 **Release image → Run workflow**，手动运行会按最新正式版的 Git 标签重新构建。完整发版步骤见 [docs/release.md](./docs/release.md)。

## 相关文档

- 需求与总规范：[docs/spec.md](./docs/spec.md)
- 前端视觉设计规范：[docs/ui-design-spec.md](./docs/ui-design-spec.md)
- 架构与 API 设计：[docs/architecture.md](./docs/architecture.md)
- 内置 OIDC（YPASS）设计规范：[docs/builtin-oidc-spec.md](./docs/builtin-oidc-spec.md)
- 自开发项目接入 YPASS 指南：[docs/oidc-integration-guide.md](./docs/oidc-integration-guide.md)
- 发版与镜像发布流程：[docs/release.md](./docs/release.md)
