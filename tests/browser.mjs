import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { productionTest, checkPermissions } from "./browser-server.mjs";

await productionTest(async ({ context, baseURL, serviceURL }) => {
  const page = await context.newPage();
  const api = context.request;
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const tab = (name) => page.getByRole("tab", { name, exact: true }).first();
  const dialog = page.locator("dialog[open]");
  const submit = () => dialog.locator("button[type=submit]").click();
  const post = async (url, data) => {
    const response = await api.post(url, { data });
    assert.ok(response.ok(), url + " " + response.status());
    return response.json();
  };
  const snapshot = async () => (await api.get("/api/backup/export")).json();
  const capture = async (name) => {
    const folder = process.env.YPAGE_SCREENSHOTS;
    if (!folder) return;
    mkdirSync(folder, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(folder, name + ".png"), animations: "disabled" });
  };
  const login = async (username) => {
    await page.fill("[name=username]", username);
    await page.fill("[name=password]", "test-password");
    await button("登录").click();
  };
  const switchControl = (name) => dialog.getByRole("switch", { name, exact: true });
  async function checkVisible(control) {
    await control.scrollIntoViewIfNeeded();
    assert.ok(await control.evaluate((item) => {
      const rect = item.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return item.contains(target);
    }), "Switch is clipped");
  }

  await page.goto("/");
  await page.waitForFunction((url) => document.querySelector("[name=site]")?.value === url, baseURL);
  await page.fill("[name=username]", "demo");
  await page.fill("[name=password]", "test-password");
  await button("显示密码").click();
  assert.equal(await page.locator("[name=password]").getAttribute("type"), "text");
  await button("隐藏密码").click();
  assert.equal(await page.locator("[name=password]").getAttribute("type"), "password");
  await button("完成初始化").click();
  await page.waitForURL(/\/interaction\//);
  await button("取消").click();
  await page.getByText(/登录已取消/).waitFor();
  await page.getByRole("link", { name: "重新登录" }).click();
  await login("demo");
  await page.waitForURL(baseURL + "/");
  await checkPermissions(api, true);
  await page.reload();
  console.log("Portal login, cancellation and permissions passed");

  await page.route("**/api/dashboard", (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await button("新建分组").click();
  await dialog.locator("input").first().fill("常用工具");
  await submit();
  await button("重试刷新").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await snapshot()).groups.length, 1);
  const groupId = (await snapshot()).groups[0].id;
  await button("添加项目").click();
  const address = dialog.getByPlaceholder("https://app.example.com", { exact: true });
  const title = dialog.getByPlaceholder("例如：个人知识库");
  await page.route("**/api/favicon**", (route) => route.fulfill({ status: 404 }));
  await page.route("**/api/meta?**", async (route) => {
    await delay(850);
    await route.fulfill({ json: { title: "旧标题", description: "旧摘要" } }).catch(() => {});
  });
  await address.fill("https://old.example.org");
  const request = page.waitForRequest(/\/api\/meta\?/);
  await address.blur();
  await request;
  await address.fill("https://docs.example.org");
  await delay(900);
  assert.equal(await title.inputValue(), "");
  await title.fill("文档管理");
  await dialog.locator("textarea").first().fill("团队文档与使用手册");
  await dialog.locator("select").filter({ has: page.locator('option[value="emoji"]') }).selectOption("emoji");
  await dialog.getByPlaceholder("🚀").fill("📚");
  if (process.env.YPAGE_SCREENSHOTS) {
    await dialog.getByText("识别标题", { exact: true }).waitFor();
    await dialog.getByLabel(/搜索别名/).fill("docs wdgl");
    await capture("first-project");
  }
  for (const [width, height] of [[1366, 900], [1920, 1080], [1366, 768], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height });
    for (const label of ["新窗口打开", "健康检查"]) await checkVisible(switchControl(label));
  }
  await switchControl("健康检查").tap();
  await dialog.getByPlaceholder("https://app.example.com/health").fill("https://");
  await submit();
  await dialog.getByText(/探测地址需要/).waitFor();
  await switchControl("健康检查").press("Space");
  await submit();
  await dialog.waitFor({ state: "hidden" });
  const doc = (await snapshot()).apps[0];
  assert.equal(doc.healthCheckEnabled, false);
  console.log("Creation, metadata cancellation, five viewports and keyboard switches passed");
  await page.setViewportSize({ width: 1366, height: 900 });
  await button("编辑分组").click();
  await button("删除分组").click();
  const add = (name, iconValue, host, description, extra = {}) => post("/api/apps", {
    groupId, name, iconType: "emoji", iconValue, url: `https://${host}.example.org`, description, ...extra,
  });
  const library = await add("知识库", "📖", "wiki", "知识沉淀与共享", {
    newOidcClient: { name: "知识库", redirectUris: ["https://wiki.example.org/api/auth/callback/ypass"] },
  });
  await submit();
  await dialog.getByText(/知识库/).waitFor();
  assert.equal((await snapshot()).apps.length, 2);
  await button("取消").click();

  const original = await snapshot();
  await api.patch("/api/apps/" + library.id, { data: { allowedGroupIds: [] } });
  await api.patch("/api/settings", { data: { siteTitle: "工作空间" } });
  await button("编辑 文档管理").click();
  await button("删除项目").click();
  await page.locator('a[href="/admin"]:visible').first().click();
  await tab("备份恢复").click();
  await page.getByText(/请先撤销/).waitFor();
  assert.ok(await button("选择 JSON 文件").isDisabled());
  await button("撤销").click();
  const choose = () => page.locator("input[type=file]").setInputFiles({
    name: "test.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(original)),
  });
  await choose();
  await dialog.getByLabel("导入方式").selectOption("replace");
  await dialog.getByText(/我确认放宽/).waitFor();
  assert.ok(await button("确认覆盖").isDisabled());
  await dialog.getByLabel("导入方式").selectOption("merge");
  await button("确认合并").click();
  await page.getByText("备份已合并").waitFor();
  // A different tab restores while this tab still has a scheduled DELETE.
  await page.goto("/");
  await button("编辑 文档管理").click();
  await button("删除项目").click();
  await button("撤销").waitFor();
  const staleDelete = page.waitForResponse((res) => res.request().method() === "DELETE" && res.url().includes(doc.id));
  await post("/api/backup/import?mode=merge", original);
  assert.equal((await staleDelete).status(), 409);
  await page.reload();
  await button("编辑 文档管理").waitFor();
  await page.goto("/admin");
  const restored = await snapshot();
  assert.equal(restored.apps.length, 2);
  assert.equal(restored.settings.siteTitle, "工作空间");
  assert.deepEqual(restored.apps.find(({ id }) => id === library.id).allowedGroupIds, []);
  await tab("站点设置").click();
  const siteTitle = page.getByLabel("站点标题");
  await siteTitle.fill("  YPAGE  ");
  await tab("导航内容").click();
  await tab("站点设置").click();
  assert.equal(await siteTitle.inputValue(), "  YPAGE  ");
  await button("保存设置").click();
  await page.getByText("站点设置已保存").waitFor();
  assert.equal(await siteTitle.inputValue(), "YPAGE");
  assert.equal(await page.getByText("未保存").count(), 0);
  console.log("Cascade conflict, undo, restore and settings passed");

  await checkCredentials();
  await checkCatalog();
  await checkSsoLaunch();
  await checkMember();
  assert.deepEqual(errors, []);
  console.log("Chromium regression suite passed");

  async function checkCredentials() {
    const path = "/api/oidc/clients";
    const registration = { name: "Test", redirectUris: ["https://test.example.org/callback"] };
    const created = await post(path, registration);
    assert.deepEqual(Object.keys(created), ["client"]);
    assert.equal("clientSecret" in created.client, false);
    const item = path + "/" + created.client.clientId;
    const edited = await (await api.put(item, { data: { ...registration, name: "Updated" } })).json();
    assert.equal(edited.client.name, "Updated");
    assert.equal("clientSecret" in edited.client, false);
    const rotated = await post(item + "/secret");
    assert.equal("clientSecret" in rotated.client, false);
    assert.equal((await api.delete(item)).status(), 204);
    const { clients } = await (await api.get(path)).json();
    assert.equal("clientSecret" in clients[0], false);
    assert.deepEqual(clients[0].allowedGroupIds, []);
    const endpoint = path + "/" + clients[0].clientId + "/secret";
    const { clientSecret } = await (await api.get(endpoint)).json();
    assert.ok(clientSecret);
    let reads = 0;
    page.on("request", (request) => { if (request.url().endsWith(endpoint)) reads++; });
    const pageResponse = await page.goto("/oidc?app=" + library.id);
    assert.ok(!(await pageResponse.text()).includes(clientSecret));
    await dialog.getByText("Client Secret", { exact: true }).waitFor();
    assert.equal(reads, 0);
    assert.ok(!(await dialog.textContent()).includes(clientSecret));
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL });
    await button("复制含密钥的配置").click();
    await button("已复制").waitFor();
    assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes(clientSecret));
    assert.ok(!(await dialog.textContent()).includes(clientSecret));
    assert.equal(reads, 1);
    await button("显示密钥").click();
    await button("隐藏密钥").waitFor();
    assert.equal(reads, 2);
    assert.ok((await dialog.locator("pre").textContent()).includes(clientSecret));
    await button("隐藏密钥").click();
    await dialog.getByRole("tab", { name: "oauth2-proxy" }).click();
    assert.ok(!(await dialog.textContent()).includes(clientSecret));
    await button("完成").click();
    await button("注册客户端").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.locator("summary").click();
    await checkVisible(switchControl("跳过授权确认"));
    await dialog.getByLabel(/接入框架/).selectOption("authjs");
    await dialog.getByPlaceholder("https://app.example.com/api/auth/callback/ypass").waitFor();
    await button("取消").click();
    console.log("Credential redaction and callback presets passed");
  }

  async function checkSsoLaunch() {
    const loginUrl = `${serviceURL}/sso/start?return=%2Fdocs`;
    const loginEntry = dialog.getByLabel(/SSO 登录入口/);
    const card = page.getByRole("link", { name: "SSO 登录 知识库", exact: true }).first();
    await page.goto("/");
    await button("编辑 知识库").click();
    await loginEntry.fill(loginUrl);
    await submit();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await snapshot()).apps.find((app) => app.id === library.id).ssoLoginUrl, loginUrl);
    await page.reload();
    assert.equal(await card.getAttribute("href"), loginUrl);

    async function checkPopup(open) {
      const [popup] = await Promise.all([page.waitForEvent("popup"), open()]);
      await popup.waitForURL(loginUrl);
      await popup.close();
    }
    await checkPopup(() => card.click());
    const shortcut = await card.locator("..").locator("kbd").textContent();
    await checkPopup(() => page.keyboard.press(shortcut));
    await page.keyboard.press("Control+k");
    const search = dialog.getByRole("combobox");
    await search.fill("知识库");
    await checkPopup(() => search.press("Enter"));

    await button("编辑 知识库").click();
    assert.equal(await loginEntry.inputValue(), loginUrl);
    await loginEntry.clear();
    await submit();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("link", { name: "打开 知识库", exact: true }).first().getAttribute("href"), library.url);
    console.log("SSO launch from cards, shortcuts and search, persistence and fallback passed");
  }

  async function checkCatalog() {
    await add("音乐", "🎧", "music", "我的音乐收藏");
    await add("日历", "📆", "calendar", "日程与提醒");
    await add("相册", "🏞️", "photos", "照片与视频");
    await add("文件中心", "🗂️", "drive", "文件存储与分享");
    const group = await post("/api/groups", { name: "开发与运维" });
    await add("代码仓库", "🧩", "git", "代码托管与协作", { groupId: group.id });
    await add("服务监控", "📊", "metrics", "指标与告警", { groupId: group.id });
    await add("部署中心", "🚀", "deploy", "构建与发布", { groupId: group.id });
    await page.goto("/");
    await capture("mobile");
    await page.setViewportSize({ width: 1366, height: 900 });
    await capture("desktop");
    await page.goto("/admin");
    await capture("admin");
    const adminFilter = page.getByLabel("筛选导航项目");
    await adminFilter.fill("代码");
    assert.equal(await page.locator(".app-row").count(), 1);
    await button("清除筛选").click();
    assert.equal(await page.locator(".app-row").count(), 9);
    await button("折叠分组 开发与运维").click();
    assert.equal(await page.locator(".app-row").count(), 6);
    await button("展开分组 开发与运维").click();
    assert.equal(await page.locator(".app-row").count(), 9);
    await api.patch("/api/apps/" + doc.id, { data: { healthCheckEnabled: true, healthCheckUrl: serviceURL } });
    await page.goto("/");
    await page.getByText("1 / 1 在线").waitFor();
    await page.route("**/api/status**", (route) => route.fulfill({ status: 503, json: {} }));
    await page.locator('button[title="刷新状态"]').click();
    await page.getByText("结果已过期").waitFor();
    await page.getByText("已过期", { exact: true }).waitFor();
    await page.unroute("**/api/status**");
    const snap = await snapshot();
    const extra = Array.from({ length: 500 - snap.apps.length }, (_, i) => ({
      ...doc, id: randomUUID(), name: "测试项目 " + i, sortOrder: 100 + i,
    }));
    await post("/api/backup/import?mode=merge", { ...snap, apps: extra });
    await page.goto("/admin?tab=backup");
    await page.keyboard.press("Control+k");
    const search = page.getByRole("combobox");
    await search.waitFor();
    assert.equal(await page.getByRole("option").count(), 30);
    await search.press("ArrowUp");
    assert.equal(await page.locator('[role=option][aria-selected=true]').getAttribute("aria-posinset"), "500");
    await search.fill("音乐");
    assert.equal(await dialog.locator("mark.cmd-mark").first().textContent(), "音乐");
    await button("清空").click();
    assert.equal(await search.inputValue(), "");
    await search.fill("yinyue");
    await page.getByRole("option", { name: /音乐/ }).waitFor();
    const popup = page.waitForEvent("popup");
    await context.route("https://music.example.org/**", (route) => route.fulfill({ body: "ok" }));
    await search.press("Enter");
    await (await popup).close();
    await page.goto("/");
    await page.getByText("常用与置顶").waitFor();
    assert.equal(await page.locator(".bento-grid [aria-label^='打开 ']").count(), 61);
    await button("加载更多项目").click();
    assert.equal(await page.locator(".bento-grid [aria-label^='打开 ']").count(), 121);
    await button("紧凑视图").click();
    assert.ok(await page.locator(".bento-grid-compact").first().isVisible());
    await page.reload();
    assert.ok(await page.locator(".bento-grid-compact").first().isVisible());
    await button("舒适卡片").click();
    assert.equal(await page.locator(".bento-grid-compact").count(), 0);
    console.log("Probe expiry, 500-card search, density switch and recent history passed");
  }

  async function checkMember() {
    await post("/api/directory/users", { username: "member", password: "test-password" });
    const directory = await (await api.get("/api/directory/users")).json();
    assert.deepEqual(Object.keys(directory).sort(), ["groups", "users"]);
    await context.clearCookies();
    await page.goto("/");
    await login("member");
    await page.waitForURL(baseURL + "/");
    await checkPermissions(api, false);
    assert.equal((await api.get("/api/oidc/clients")).status(), 403);
    assert.equal((await api.get("/api/oidc/clients/" + library.oidcClientId + "/secret")).status(), 403);
  }
});
