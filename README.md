# YPAGE & YPASS

个人自开发、自部署项目统一导航主页（**YPAGE**）与内置的统一 OIDC 认证中心（**YPASS**）。

## 核心特性

- **全站强登录保护**：未登录访问页面会启动 YPASS 登录，受保护的 API 返回 `401`（前端自动重定向重新登录）。
- **跨主域名免密 SSO**：基于 OIDC Authorization Code + PKCE。YPAGE 和业务项目可部署在不同主域名下并复用 YPASS 登录会话。首次接入各客户端时需要确认授权。
- **单镜像一体化部署**：Next.js、YPASS 和 SQLite 运行在同一个容器，使用一个数据卷。
- **高效导航体验**：自适应 Bento 玻璃卡片、常用/置顶卡片、`1–9` 快捷键直达、`⌘K / Ctrl+K` 拼音（全拼与首字母）命令搜索、三态主题切换（跟随系统/浅色/深色）与移动端折叠导航。
- **内置管理与运维工具**：目录页可直接添加分组和项目；管理中心负责排序、站点设置、用户和备份。支持乐观更新拖拽排序、单卡撤销删除、网页标题自动识别、服务在线状态探测、Favicon 自动解析、用户管理、JSON 导入导出备份，以及可立即生效的 OIDC 客户端注册。

登录后访问 `/` 进入自适应的玻璃卡片目录，可直接添加分组和项目。`/admin` 管理排序、站点设置、登录用户和 JSON 备份，初始化管理员在 `/oidc` 注册和管理业务应用的 OIDC 客户端。

## 快速部署

使用 Docker Compose 2.23.1 或更新版本。部署最新正式版时，把 [docker-compose.ghcr.yml](./docker-compose.ghcr.yml) 保存到部署目录，在该目录运行以下命令。以后更新也使用同一条命令，Compose 会拉取 `ghcr.io/amaoworks/ypage:latest`。

```bash
docker compose -f docker-compose.ghcr.yml up -d
```

从源码部署时，在仓库根目录运行 `docker compose up -d --build`。两种方式默认都绑定 `127.0.0.1:3000`。已有部署在同一目录、同一 Compose 项目名下切换时，会复用 `ypage-data` 数据卷。

1. 在现有反向代理中，用一个 HTTPS 域名转发到 `http://127.0.0.1:3000`。这个域名同时作为 YPAGE 站点地址和 OIDC Issuer。请确保反代设置 `Host`、`X-Forwarded-Proto` 和 `X-Forwarded-For`（例如 Nginx 中的 `proxy_set_header X-Forwarded-For $remote_addr;`），登录限流依赖反代写入的真实客户端 IP。[Nginx 模板](deploy/nginx/ypage.example.conf)
2. 在服务器本机打开 **http://localhost:3000**，填写站点的 HTTPS 地址和第一个管理员账号，点击「完成初始化」。远程服务器可用 `ssh -L 3000:127.0.0.1:3000 user@server` 从自己的电脑访问初始化页。也可在首次启动前设置私密的 `YPAGE_SETUP_TOKEN`，直接从 YPAGE 的 HTTPS 域名初始化。
3. 初始化会生成 OIDC 客户端密钥和会话密钥。页面会跳转到 YPAGE 的 HTTPS 地址，使用刚创建的账号登录。初始化入口会在成功后关闭。
4. 管理员访问 **/admin → 用户管理** 查看账号列表、新增用户、重置密码或移除成员。新用户可立即登录，同一账号也可用于已接入 PASS 的应用。登录用户沿用原有的导航内容管理权限。

**端口和持久化**。可用部署目录中的 `.env` 设置 `YPAGE_PORT`，并将反代指向该端口。账号、域名配置、客户端和签名密钥都存放在 `ypage-data` 卷，重启或更新容器后仍然保留。后台 JSON 导出只包含导航数据。执行 Compose 的 `down -v` 会删除数据卷。

也可以在 Compose 的 `volumes` 中使用 `./data:/app/data`，将数据库保存在部署目录下。容器启动时会按需修正挂载目录和现有 SQLite 文件的权限，再以 `node` 用户运行 YPAGE。如果通过 Compose 的 `user:` 指定了非 root 用户，数据目录需要事先对该用户可写。

**局域网和 Tailscale 服务**可以直接使用服务的 HTTP 或 HTTPS 地址。在线状态、网页标题和图标均由容器访问该地址获取，无需登记主机、端口或网段。使用主机名时，容器需要能解析该名称。

**更换公开域名**。先让反代把新域名指到现有本机端口，再传一次新 HTTPS 地址：

```bash
YPAGE_PUBLIC_URL=https://new.example.com docker compose -f docker-compose.ghcr.yml up -d
```

源码部署使用相同的环境变量，省略 `-f docker-compose.ghcr.yml`。YPAGE 会把新域名保存为站点地址和 OIDC Issuer，并更新自身的 OIDC 回调。账号、导航数据、密钥以及已登记的其他客户端会保留，原 Issuer 的会话与令牌会失效。后续启动可省略 `YPAGE_PUBLIC_URL`。用户需要重新登录，已接入 SSO 的其他应用需要更新 Issuer。

**使用独立认证域名**。在初始化时填写 YPASS 地址，把站点域名和认证域名都反代到同一个本机端口。[独立认证域名配置示例](deploy/nginx/pass.example.conf)

## 本地开发

使用 Node.js 24 和 pnpm 10。开启本地开发身份后即可直接测试 API。

```bash
pnpm install
YPAGE_DB_PATH=data/ypage-dev.db DEV_AUTH_BYPASS=true pnpm dev
curl http://localhost:3000/api/dashboard
```

本地 SQLite 默认位于 `data/ypage.db`。使用 HTTPS 反代并设置 `YPAGE_MANAGED=true` 可调试完整认证流程。使用 `YPAGE_DB_PATH` 可切换数据库文件。

## 发布镜像

在 GitHub 上发布 Release 会触发 **Release image** 工作流，将镜像推到 `ghcr.io/amaoworks/ypage`。工作流成功后，正式版的版本标签和 `latest` 指向同一镜像，预发布只使用版本标签。如果最新正式版缺少镜像，可在 GitHub Actions 中打开 **Release image → Run workflow**。手动运行会按最新正式版的 Git 标签重新构建。

## 相关文档

- 需求与总规范：[docs/spec.md](./docs/spec.md)
- 前端视觉设计规范（Bento Frosted）：[docs/ui-design-spec.md](./docs/ui-design-spec.md)
- 架构与 API 设计：[docs/architecture.md](./docs/architecture.md)
- 内置 OIDC（YPASS）设计规范：[docs/builtin-oidc-spec.md](./docs/builtin-oidc-spec.md)
- 自开发项目接入 YPASS 指南：[docs/oidc-integration-guide.md](./docs/oidc-integration-guide.md)
- 前端风格原型：[docs/mockups/style-2-bento-frosted.html](./docs/mockups/style-2-bento-frosted.html)（早期归档见 [docs/archive/mockups/](./docs/archive/mockups/)）
