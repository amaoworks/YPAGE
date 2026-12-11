# YPAGE & YPASS 项目需求与落盘规范

> 状态：后端、部署配置和石纸曜石质感主页 / 管理界面已实现。

## 1. 核心目标

构建一套面向个人自开发、自部署项目的统一导航主页（**YPAGE**）与统一身份认证中心（**YPASS**，基于 [oidc-provider](https://github.com/panva/node-oidc-provider)），打包为 Docker 镜像并通过 Docker Compose 部署。

### 关键场景
1. **登录即免密跳转**：登录 YPAGE 主页后，点击卡片进入任意已接入 YPASS 的自部署项目，无需重复输入密码。
2. **统一认证入口**：所有自开发项目均可接入标准 OIDC（YPASS），提供「使用 YPASS 登录」能力。
3. **跨主域名兼容**：宿主机使用 **Nginx 反代**，YPAGE、YPASS 与各业务项目部署在**不同主域名**下。

---

## 2. 技术与架构决策

| 维度 | 最终决策 | 说明 |
| :--- | :--- | :--- |
| **认证中心 (YPASS)** | **内置 oidc-provider** | 用户与 OIDC 客户端保存在 SQLite，可在网页中管理 |
| **跨主域免密机制** | **标准 OIDC + YPASS 登录会话** | 跨主域由浏览器跳转至 YPASS，复用其登录会话。客户端首次确认授权后可静默回跳 |
| **无登录功能老项目兜底** | Nginx + `oauth2-proxy`（可选） | 若未来有不想改代码的跨主域小工具，旁挂 `oauth2-proxy` 对接 YPASS OIDC 即可 |
| **YPAGE 形态与技术栈** | **Next.js (App Router Standalone) + 模块化原生 CSS + Lucide + SQLite** | 前后端一体化单 Docker 镜像（`output: "standalone"`），零多余样式框架依赖，无 CORS 烦恼 |
| **数据存储** | **SQLite**（挂载 `/app/data/ypage.db`） | 零外部数据库依赖，WAL 模式，支持 JSON 一键导入/导出备份 |
| **部署编排** | `docker-compose.ghcr.yml` 拉取最新正式版镜像，`docker-compose.yml` 从源码构建 | 只发布 YPAGE 的本机端口，由宿主机 Nginx 提供 HTTPS，默认站点和认证服务共用一个域名 |

---

## 3. 访问控制与安全规范

- **全站强登录保护**：导航卡片不区分公开/私密，**全部必须登录后可见**。
- **路由拦截**：未登录访问 `/`、`/admin` 等任意页面直接 302 跳转至 `/api/auth/login`，拉起 YPASS OIDC (Authorization Code + PKCE `S256` + `state` + `nonce`) 登录流程；未登录访问 `/api/*`（除 `/api/health`、初始化、登录、回调和登出）统一返回 `401 Unauthorized`，前端收到 401 自动重定向重新登录。
- **Session 管理与安全头**：服务端签发 `HttpOnly + Secure + SameSite=Lax` JWT Cookie，绝不向前端暴露 `OIDC_CLIENT_SECRET`；响应默认附加 `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy` 与 `Permissions-Policy`，`/api/favicon` 附加沙箱 CSP。

---

## 4. 前端视觉风格

- **视觉定位**：**Atelier Stone & Machined Obsidian（石纸曜石）** —— 温润石纸浅色与精工曜石深色双主题，结合细颗粒纹理、内凹轨道与浮起键帽层级、低饱和矿物色图标底座与朱砂红信号点缀，页面宽度随窗口自适应。
- **零预置起点**：首次初始化数据库只写入默认站点设置，不预置示例分组或第三方链接，由用户自由新建分组与项目。
- **详细规范**：见 [docs/ui-design-spec.md](./ui-design-spec.md)

---

## 5. 功能范围清单

### 5.1 主页导航（`/`）
- **顶部导航栏**：品牌 Logo、**全局命令搜索框（`⌘K / Ctrl+K` / `/`）**（支持名称、拼音全拼/首字母、描述和域名检索并回车直达）、浅色 / 深色 / 跟随系统三态主题切换、管理界面入口、当前登录用户与退出登录，移动端自动折叠为抽屉菜单。
- **分组卡片网格**支持按分组筛选（同步至 URL `?group=`）、在筛选条上新建分组、按网址快速添加项目、卡片编辑与置顶、`1–9` 数字快捷键、自动图标、在线状态及 SSO 接入状态。初始化管理员可在卡片编辑窗口绑定已有客户端或新建客户端，并设置允许访问的用户组。
- **个人偏好**支持按账号同步置顶和默认分组。带有 `?group=` 的导航地址优先使用指定分组。

### 5.2 内置管理界面（`/admin`）
管理界面按 **导航内容 / 站点设置 / 用户管理 / 备份恢复** 四个标签页组织（同步至 URL `?tab=`）：
- **分组与项目卡片管理**：新增、编辑（含自动识别网页标题和未保存离开提示）、删除（支持 5 秒撤销）、乐观更新拖拽排序与跨分组移动、健康检查开关与条件显示自定义探测 URL、图标实时预览。
- **站点设置**：站点标题、副标题、认证品牌、默认主题、健康检查开关与间隔。
- **用户管理**（初始化管理员可见）支持创建账号、分配用户组、设置只读成员或目录编辑者、重置密码与删除非管理员成员。目录编辑者可维护有权查看的卡片，初始化管理员管理应用分配、客户端、站点配置和备份。
- **数据备份**：一键导出完整 JSON 快照、拖拽或选择文件校验后导入恢复（支持覆盖 / 合并模式）。
- **YPASS 客户端管理（`/oidc`）**：展示 Issuer 和 Discovery，支持即时注册客户端、修改回调、跳过授权确认、随时查看凭据、轮换密钥或删除。

### 5.3 配套运维与交付物
- `Dockerfile`（Next.js standalone 多阶段最小镜像 + `HEALTHCHECK`）
- `docker-compose.yml` 和 `docker-compose.ghcr.yml`（均运行单个 YPAGE 容器并持久化到 `ypage-data` 卷）
- `deploy/nginx/pass.example.conf` & `deploy/nginx/ypage.example.conf`（跨主域名 HTTPS 反代模板）
- `docs/oidc-integration-guide.md`（自开发项目接入 YPASS 速查指南）
