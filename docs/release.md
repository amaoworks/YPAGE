# 发版与镜像发布流程

本文档记录 YPAGE 打 Tag、发布 GitHub Release 以及自动构建 GHCR 镜像的简要流程（工作流定义见 [.github/workflows/release-image.yml](../.github/workflows/release-image.yml)）。

## 1. 更新版本并完成本地校验

在 `main` 分支确认改动完成后，更新 [package.json](../package.json) 中的 `version`（例如改为 `0.2.1`），并运行本地校验：

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install --with-deps chromium --only-shell
pnpm test:browser
```

> 如果增删了依赖，先运行 `pnpm install` 更新 `pnpm-lock.yaml`，再执行上述校验。

[Checks](../.github/workflows/checks.yml) 对 PR 和 main 推送运行以上校验，独立于镜像发布。发布前按[运维指南](operations.md)演练旧库升级和回滚，记录镜像摘要、数据库版本、权限默认值和接口变化。本分支将支持的旧库迁移到 8，旧镜像回滚需配套旧备份。

## 2. 提交并推送 Tag

使用附注标签（`vX.Y.Z`）并将 `main` 与标签一起推到远端：

```bash
git add -A
git commit -m "<变更摘要>，发布 vX.Y.Z"
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin main vX.Y.Z
```

> 仅推送 Tag 不会触发镜像构建。

## 3. 创建并发布 GitHub Release

使用 `gh` CLI 发布（也可在 GitHub 仓库的 **Releases → Draft a new release** 中选择 `vX.Y.Z` 发布）：

```bash
gh release create vX.Y.Z --title vX.Y.Z --notes "<更新说明>"
```

- 预发布版本加上 `--prerelease`，构建后只会推送版本标签，不会覆盖 `latest`。
- 正式版发布后会自动触发 **Release image** 工作流，执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`，通过后推送 `ghcr.io/amaoworks/ypage:vX.Y.Z` 并同步更新 `latest`。

## 4. 确认镜像构建（及手动补发）

查看最近的构建记录并等待完成：

```bash
gh run list --workflow release-image.yml --limit 5
gh run watch <run-id> --exit-status
```

如果最新正式版需要重新构建镜像，可手动触发补发（工作流会自动查找最新正式版 Release 的 Tag 进行构建）：

```bash
gh workflow run release-image.yml --ref main
```

## 5. 部署端更新镜像

工作流成功后，在部署目录拉取并重启容器：

```bash
docker compose -f docker-compose.ghcr.yml pull
docker compose -f docker-compose.ghcr.yml up -d
```
