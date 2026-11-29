# YPAGE & YPASS 项目需求与落盘规范

> 状态：后端、部署配置和 Bento Frosted 主页 / 管理界面已实现。

## 1. 核心目标

构建一套面向个人自开发、自部署项目的统一导航主页（**YPAGE**）与统一身份认证中心（**YPASS**，直接复用 [Tinyauth v5](https://github.com/tinyauthapp/tinyauth)），打包为 Docker 镜像并通过 `docker-compose.yml` 一键编排部署。

### 关键场景
1. **登录即免密跳转**：登录 YPAGE 主页后，点击卡片进入任意已接入 YPASS 的自部署项目，无需重复输入密码。
2. **统一认证入口**：所有自开发项目均可接入标准 OIDC（YPASS），提供「使用 YPASS 登录」能力。
3. **跨主域名兼容**：宿主机使用 **Nginx 反代**，YPAGE、YPASS 与各业务项目部署在**不同主域名**下。

---

## 2. 技术与架构决策

| 维度 | 最终决策 | 说明 |
| :--- | :--- | :--- |
| **认证中心 (YPASS)** | **Tinyauth v5.2** (`ghcr.io/tinyauthapp/tinyauth:v5.2.0`) | 原生通过 OIDC Basic OP 认证；通过 LLDAP 管理登录用户，使用配置文件登记 OIDC Client |
| **跨主域免密机制** | **标准 OIDC + Tinyauth 登录会话** | 跨主域由浏览器跳转至 Tinyauth，复用其登录会话。客户端首次确认授权后可静默回跳 |
| **无登录功能老项目兜底** | Nginx + `oauth2-proxy`（可选） | 若未来有不想改代码的跨主域小工具，旁挂 `oauth2-proxy` 对接 Tinyauth OIDC 即可 |
| **YPAGE 形态与技术栈** | **Next.js (App Router Standalone) + 模块化原生 CSS + Lucide + SQLite** | 前后端一体化单 Docker 镜像（`output: "standalone"`），零多余样式框架依赖，无 CORS 烦恼 |
| **数据存储** | **SQLite**（挂载 `/app/data/ypage.db`） | 零外部数据库依赖，WAL 模式，支持 JSON 一键导入/导出备份 |
| **部署编排** | `docker-compose.yml`（YPAGE、Tinyauth、LLDAP） | 只发布 YPAGE 的本机端口，由宿主机 Nginx 提供 HTTPS，默认站点和认证服务共用一个域名 |

---

## 3. 访问控制与安全规范

- **全站强登录保护**：导航卡片不区分公开/私密，**全部必须登录后可见**。
- **路由拦截**：未登录访问 `/`、`/admin` 等任意页面直接 302 跳转至 `/api/auth/login`，拉起 YPASS OIDC (Authorization Code + PKCE `S256` + `state` + `nonce`) 登录流程；未登录访问 `/api/*`（除 `/api/health`、初始化、登录、回调和登出）统一返回 `401 Unauthorized`，前端收到 401 自动重定向重新登录。
- **Session 管理与安全头**：服务端签发 `HttpOnly + Secure + SameSite=Lax` JWT Cookie，绝不向前端暴露 `OIDC_CLIENT_SECRET`；响应默认附加 `CSP`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy` 与 `Permissions-Policy`。

---

## 4. 前端视觉风格（已定稿）

- **选定风格**：**风格二 — Bento Frosted（柔光玻璃卡片）**，页面宽度随窗口自适应
- **基准原型**：[docs/mockups/style-2-bento-frosted.html](./mockups/style-2-bento-frosted.html)
- **详细规范**：见 [docs/ui-design-spec.md](./ui-design-spec.md)

---

## 5. 功能范围清单

### 5.1 主页导航（`/`）
- **顶部导航栏**：品牌 Logo、**全局命令搜索框（`⌘K / Ctrl+K` / `/`）**（支持名称、拼音全拼/首字母、描述和域名检索并回车直达）、浅色 / 深色 / 跟随系统三态主题切换、管理界面入口、当前登录用户与退出登录，移动端自动折叠为抽屉菜单。
- **分组卡片网格**：支持按分组筛选（同步至 URL `?group=`）、在筛选条上新建分组、每组末尾用网址快速添加项目（更多选项打开同一张编辑抽屉）、卡片上编辑与置顶、**常用与置顶**卡片区、`1–9` 数字快捷键快速打开、自动 Favicon / Lucide 图标 / 自定义图片 URL / Emoji、一句话描述、**实时在线状态圆点**（服务端并发轻量探测 + 延迟毫秒数）及可点进接入说明的 `SSO` 标识。

### 5.2 内置管理界面（`/admin`）
管理界面按 **导航内容 / 站点设置 / 用户管理 / 备份恢复** 四个标签页组织（同步至 URL `?tab=`）：
- **分组与项目卡片管理**：新增、编辑（含自动识别网页标题和未保存离开提示）、删除（支持 5 秒撤销）、乐观更新拖拽排序与跨分组移动、健康检查开关与条件显示自定义探测 URL、图标实时预览。
- **站点设置**：站点标题、副标题、认证品牌、默认主题、健康检查开关与间隔。
- **用户管理**（初始化管理员可见）：查看 LLDAP 用户列表、创建登录用户、重置密码与删除非管理员成员。
- **数据备份**：一键导出完整 JSON 快照、拖拽或选择文件校验后导入恢复（支持覆盖 / 合并模式）。
- **YPASS 接入说明（`/oidc`）**：按步骤展示 Issuer / Discovery、为指定项目生成 Client ID、一次性密钥、回调地址、环境变量和 Tinyauth 客户端片段，并说明登记后需重启 Tinyauth。密钥不保存在 YPAGE。

### 5.3 配套运维与交付物
- `Dockerfile`（Next.js standalone 多阶段最小镜像 + `HEALTHCHECK`）
- `docker-compose.yml`（YPAGE、Tinyauth、LLDAP）
- `deploy/tinyauth/config.example.yaml`（YPASS 品牌定制 + OIDC Client 模板）
- `deploy/nginx/pass.example.conf` & `deploy/nginx/ypage.example.conf`（跨主域名 HTTPS 反代模板）
- `docs/oidc-integration-guide.md`（自开发项目接入 YPASS 速查指南）
