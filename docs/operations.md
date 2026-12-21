# 部署、备份和恢复演练

## 首次安装和身份来源

**先限制访问。** 首个成功提交初始化表单的访客会成为唯一初始化管理员。只发布到回环地址，在反代或防火墙上临时只允许管理员 IP 或 VPN 访问整个站点，包含 `/api/setup`。双域名时两个入口都要限制。确认管理员已登录且 `/api/setup/status` 返回 `{"ready":true}`，再向预期用户开放。若未操作就显示已完成，请先隔离实例、核查日志和数据来源。

| 模式 | 配置 | 权限与变更 |
| --- | --- | --- |
| Compose 单域名 | 保持 `YPAGE_MANAGED=true`，站点和 Issuer 共用 HTTPS 源地址 | 可用 `YPAGE_PUBLIC_URL` 固定这两个地址。设置后不显示独立认证域名输入框。 |
| 内置 YPASS 双域名 | 留空 `YPAGE_PUBLIC_URL`，首次安装时展开「使用单独的认证域名」。两个 HTTPS 域名都代理到同一容器。 | 管理员仍由本地初始化产生。给双域名实例设置 `YPAGE_PUBLIC_URL` 会把两个地址合为一个，移除变量不会自动还原。当前没有独立修改其中一个域名的管理界面。 |
| 手动使用外部 Issuer | 不启用 `YPAGE_MANAGED`。按 [.env.example](../.env.example) 设置 `YPAGE_URL`、`OIDC_ISSUER`、客户端 ID 和密钥、至少 32 字节的随机 `SESSION_SECRET`。在上游登记 `<YPAGE_URL>/api/auth/callback`。 | 不使用内置初始化。默认所有登录者只读。用 `GET /api/auth/me` 核实指定账号的 `user.sub`，将单个精确值填入 `OIDC_ADMIN_SUB` 并重启。该账号可管理目录、站点和快照，不管理内置账号或客户端。更换 Issuer 时重新核对身份、轮换会话密钥，使用独立数据卷。 |

反代保留原始 Host（包括非默认端口），传递 `X-Forwarded-Proto: https`。使用不带路径的 HTTPS 地址。单域名改址前先备份，验证新域名和证书，再按 [README](../README.md) 重建容器。启动时变更地址会清除 YPASS 会话、授权和令牌，业务应用也要更新 Issuer 并重新登录。

## 两种备份的边界

- 管理中心的 JSON 包含分组、项目、搜索别名、绑定 ID、访问组 ID 和站点设置，可能含内网地址。文件上限为 5 MiB，超限时导出和导入都返回 413。合并保留现有配置、绑定和权限，覆盖前核对预览及权限变化。快照不能恢复账号、用户组、客户端密钥、签名密钥、会话或个人偏好。
- 完整恢复需要备份整个数据目录，另存部署配置、镜像标签及摘要、域名、反代配置和外部密钥。最近访问只保存在浏览器。备份含登录凭据和签名私钥，应加密离线保管、限制读取、按保留期销毁。不要上传到工单或代码仓库。

## 升级前停服备份

以下命令适用于默认 GHCR Compose，使用 POSIX shell 和 Docker。源码部署请替换文件名。先确认服务名与实际挂载路径，用新的备份目录，维护窗口内暂停写入。命令中的 `docker cp` 同时适用于命名卷和绑定目录，保留 SQLite 的 WAL、SHM 和其他文件。自定义数据库路径时请复制实际目录。不要在运行中单独复制 `ypage.db`。

```bash
set -eu
umask 077
backup="$HOME/ypage-backups/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$HOME/ypage-backups"
mkdir "$backup"
container=$(docker compose -f docker-compose.ghcr.yml ps -q ypage)
test -n "$container"
image=$(docker inspect --format '{{.Image}}' "$container")
docker inspect --format '{{.Config.Image}} {{.Image}} {{json .Mounts}}' "$container" > "$backup/deployment.txt"
docker image inspect --format '{{json .RepoDigests}}' "$image" >> "$backup/deployment.txt"
docker image save -o "$backup/image.tar" "$image"
docker compose -f docker-compose.ghcr.yml stop ypage
docker cp "$container:/app/data/." "$backup/data"
test -s "$backup/data/ypage.db"
docker compose -f docker-compose.ghcr.yml start ypage
docker run --rm --network none --entrypoint node -v "$backup/data:/backup:ro" "$image" -e '
  const db = new (require("node:sqlite").DatabaseSync)("/backup/ypage.db", {readOnly:true})
  console.log(db.prepare("PRAGMA user_version").get(), db.prepare("PRAGMA integrity_check").all())
' > "$backup/check.txt"
cat "$backup/check.txt"
```

如果复制失败，先排除空间或路径问题，按需用上面的 `start` 恢复原服务。若只读挂载上 SQLite 需要创建 WAL 辅助文件，复制到新的可写演练目录后运行检查。确认 `integrity_check` 仅返回 `ok`。在升级切换前保持停写或重新取一次最终备份，防止漏掉演练期间新增的数据。

本分支读取空库及 SQLite `user_version` 4–8。4 迁移旧成员关系，4/5 还迁移目录权限，低于 7 的受支持库会增加搜索别名、导入版本和创建去重表，低于 8 的受支持库会增加项目的 SSO 登录入口字段。完成后为 **8**。0 仅用于初始化空库。其他版本先用对应历史镜像在副本上核对升级路径，切勿手改版本号或清空生产卷。

## 隔离演练与回滚

1. 准备隔离主机或虚拟机，阻断生产网络、公共 DNS 和真实业务回调。仅演练浏览器通过本地 DNS 或 hosts 将原域名指向演练反代，用测试环境信任的证书。避免使用生产浏览器的 Cookie。
2. 在同一 shell 用新目录启动原镜像副本。跨主机先从加密备份中恢复文件并用 `docker image load -i "$backup/image.tar"` 加载原镜像。将 `image` 设为记录的镜像 ID。例子使用托管模式，演练端口仅供本机反代连接。

```bash
drill=$(mktemp -d)
cp -a "$backup/data" "$drill/data"
docker run -d --name ypage-drill -p 127.0.0.1:3300:3000 \
  -e YPAGE_MANAGED=true -v "$drill/data:/app/data" "$image"
curl --retry 10 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:3300/api/health
```

3. 校验下表，再登录管理员和普通成员，检查分组、置顶、用户组、受限项目可见性、Issuer 和 JWKS。用隔离的已绑定测试应用完成一次授权码交换，验证用户组声明。运行 `docker stop ypage-drill`。用另一份全新副本、另一容器名和拟升级的固定版本重复演练，验证迁移和登录。
4. 通过后再升级生产实例。需要回滚时停止新实例，单独保留迁移后的数据，将**旧镜像与同一时间点的旧数据副本**一起恢复。把 Compose 的 `image` 固定到记录的旧摘要，关闭自动拉取，挂载复制到新路径的旧数据目录，恢复配套配置并确认没有残留改域名变量。启动、验证后再切流量。回滚将丢失备份后的写入，也可能恢复旧授权，请核对并撤销不应保留的会话。不要把旧程序直接指向升级后的数据库，不要执行 `down -v`。

## 逐步排障

| 检查 | 预期 | 异常时先核对 |
| --- | --- | --- |
| `GET /api/health` | 200，`{"status":"ok"}` | 容器日志、磁盘空间、目录权限、库版本 |
| 托管站点 `GET /api/setup/status` | 初次安装前 `{"ready":false}`，之后为 true | 是否挂载了正确的卷、Compose 项目名是否变化 |
| Issuer 的 `GET /.well-known/openid-configuration` | 200，`issuer` 精确一致且有授权、令牌和公钥端点 | 域名、证书、反代 Host 和协议 |
| 匿名打开 `/` | 跳到登录，成功回到原站，`/api/auth/me` 返回当前用户 | Cookie、HTTPS、时钟、五分钟内完成回跳，取消可点「重新登录」 |
| 业务应用登录 | 回调含授权码，服务端换令牌成功，绑定卡片刷新后显示「SSO 已验证」 | 核对完整 redirect_uri、PKCE verifier、客户端验证方式、最新密钥、允许组。授权码只能用一次。 |

排障记录中移除 Cookie、令牌、授权码、密钥和用户信息。
