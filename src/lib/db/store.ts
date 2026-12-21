import { createHash, randomUUID } from "node:crypto";
import type { SQLOutputValue } from "node:sqlite";
import type { z } from "zod";
import type { ImportMode, ImportPreview } from "@/lib/backup";
import { allowsGroupMember } from "@/lib/catalog-access";
import { ApiError } from "@/lib/http/api";
import type { ClientInput } from "@/lib/oidc/client-input";
import { listClientOptions, registerClient } from "@/lib/oidc/clients";
import { insertionIndex } from "@/lib/order";
import { getDb, transaction } from "./index";
import {
  type App, type Backup, type Group, type Settings, appSchema, defaultSettings, maxSortOrder, settingsSchema,
  type appOrder, type groupOrder, type newGroup, type newApp, type editGroup, type editApp,
} from "./schema";

const groupColumns = `
  id, name, description, icon, sort_order AS sortOrder, created_at AS createdAt, updated_at AS updatedAt
`;
const appColumns = `
  id, group_id AS groupId, name, aliases, description, url, sso_login_url AS ssoLoginUrl,
  icon_type AS iconType, icon_value AS iconValue,
  sso_enabled AS ssoEnabled, health_check_enabled AS healthCheckEnabled, health_check_url AS healthCheckUrl,
  open_in_new_tab AS openInNewTab, sort_order AS sortOrder, created_at AS createdAt, updated_at AS updatedAt,
  oidc_client_id AS oidcClientId, allowed_group_ids AS allowedGroupIds,
  (SELECT verified_at FROM oidc_clients WHERE client_id = apps.oidc_client_id) AS oidcVerifiedAt
`;

function toApp(row: Record<string, SQLOutputValue>): App {
  return {
    ...row,
    ssoEnabled: row.ssoEnabled === 1,
    healthCheckEnabled: row.healthCheckEnabled === 1,
    openInNewTab: row.openInNewTab === 1,
    allowedGroupIds: row.allowedGroupIds === null ? null : JSON.parse(String(row.allowedGroupIds)),
  } as App;
}

export function listGroups(): Group[] {
  return getDb().prepare(`SELECT ${groupColumns} FROM groups ORDER BY sort_order, created_at, id`).all() as Group[];
}

export function listApps(groupId?: string, subject?: string): App[] {
  const clauses: string[] = [];
  const params: string[] = [];
  if (groupId !== undefined) {
    clauses.push("group_id = ?");
    params.push(groupId);
  }
  if (subject !== undefined) {
    clauses.push(allowsGroupMember);
    params.push(subject);
  }
  const filter = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const query = getDb().prepare(`SELECT ${appColumns} FROM apps ${filter} ORDER BY sort_order, created_at, id`);
  return query.all(...params).map(toApp);
}

export function hasVisibleAppUrl(url: string, subject: string): boolean {
  return Boolean(getDb().prepare(`SELECT 1 FROM apps WHERE url = ? AND ${allowsGroupMember} LIMIT 1`).get(url, subject));
}

function notFound(entity: "Group" | "App") {
  return new ApiError(404, "not_found", entity === "Group" ? "分组不存在" : "项目不存在");
}

function findGroup(id: string): Group {
  const row = getDb().prepare(`SELECT ${groupColumns} FROM groups WHERE id = ?`).get(id);
  if (!row) throw notFound("Group");
  return row as Group;
}

function findApp(id: string, subject?: string): App {
  const db = getDb();
  const row = subject === undefined
    ? db.prepare(`SELECT ${appColumns} FROM apps WHERE id = ?`).get(id)
    : db.prepare(`SELECT ${appColumns} FROM apps WHERE id = ? AND ${allowsGroupMember}`).get(id, subject);
  if (!row) throw notFound("App");
  return toApp(row);
}

function nextGroupOrder(): number {
  const row = getDb().prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS position FROM groups").get();
  return Math.min(Number(row?.position), maxSortOrder);
}

function nextAppOrder(groupId: string): number {
  const row = getDb().prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS position FROM apps WHERE group_id = ?").get(groupId);
  return Math.min(Number(row?.position), maxSortOrder);
}

function writeGroup(group: Group): void {
  getDb().prepare(`
    INSERT INTO groups (id, name, description, icon, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, description = excluded.description, icon = excluded.icon,
      sort_order = excluded.sort_order, created_at = excluded.created_at, updated_at = excluded.updated_at
  `).run(group.id, group.name, group.description, group.icon, group.sortOrder, group.createdAt, group.updatedAt);
}

function writeApp(app: App): void {
  getDb().prepare(`
    INSERT INTO apps (
      id, group_id, name, aliases, description, url, sso_login_url, icon_type, icon_value, sso_enabled, health_check_enabled,
      health_check_url, open_in_new_tab, sort_order, created_at, updated_at, oidc_client_id, allowed_group_ids
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      group_id = excluded.group_id, name = excluded.name, aliases = excluded.aliases, description = excluded.description,
      url = excluded.url, sso_login_url = excluded.sso_login_url, icon_type = excluded.icon_type, icon_value = excluded.icon_value,
      sso_enabled = excluded.sso_enabled, health_check_enabled = excluded.health_check_enabled,
      health_check_url = excluded.health_check_url, open_in_new_tab = excluded.open_in_new_tab,
      sort_order = excluded.sort_order, created_at = excluded.created_at, updated_at = excluded.updated_at,
      oidc_client_id = excluded.oidc_client_id, allowed_group_ids = excluded.allowed_group_ids
  `).run(
    app.id, app.groupId, app.name, app.aliases ?? "", app.description, app.url, app.ssoLoginUrl ?? null, app.iconType, app.iconValue,
    Number(app.ssoEnabled), Number(app.healthCheckEnabled), app.healthCheckUrl, Number(app.openInNewTab),
    app.sortOrder, app.createdAt, app.updatedAt, app.oidcClientId ?? null, encodeGroupIds(app.allowedGroupIds),
  );
}

function encodeGroupIds(ids: string[] | null | undefined): string | null {
  return ids == null ? null : JSON.stringify(ids);
}

function existingGroupIds(ids: string[]): string[] {
  const group = getDb().prepare("SELECT 1 FROM directory_groups WHERE id = ?");
  return ids.filter((id) => group.get(id));
}

function validateAccessGroups(ids: string[] | null | undefined) {
  if (ids && existingGroupIds(ids).length !== ids.length) {
    throw new ApiError(400, "invalid_group", "所选用户组不存在，请刷新后重试");
  }
}

// Call inside the card's write transaction so registration and binding commit together.
function saveApp(app: App, newOidcClient?: ClientInput, inheritClientAccess = false): App {
  if (app.oidcClientId && newOidcClient) {
    throw new ApiError(400, "invalid_input", "请选择已有客户端或新建一个客户端");
  }
  const id = newOidcClient ? registerClient(newOidcClient).clientId : app.oidcClientId ?? null;
  const db = getDb();
  let ids = app.allowedGroupIds ?? null;
  if (id) {
    const client = db.prepare("SELECT allowed_group_ids FROM oidc_clients WHERE client_id = ?").get(id);
    if (!client) throw new ApiError(400, "invalid_client", "所选客户端不存在，请刷新后重试");
    if (db.prepare("SELECT 1 FROM apps WHERE oidc_client_id = ? AND id <> ?").get(id, app.id)) {
      throw new ApiError(409, "client_already_linked", "该客户端已绑定其他项目");
    }
    if (inheritClientAccess && ids === null && typeof client.allowed_group_ids === "string") {
      ids = JSON.parse(client.allowed_group_ids);
    }
    db.prepare("UPDATE oidc_clients SET allowed_group_ids = ? WHERE client_id = ?")
      .run(encodeGroupIds(ids), id);
  }
  writeApp({ ...app, oidcClientId: id, ssoEnabled: Boolean(id) || app.ssoEnabled, allowedGroupIds: ids });
  return findApp(app.id);
}

function newRecord(id: string) {
  const now = new Date().toISOString();
  return { id, createdAt: now, updatedAt: now };
}

type CreateRequest = { key: string; subject: string };
function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Claim the request and write its record in the same transaction.
function createId(kind: "group" | "app", input: unknown, request?: CreateRequest) {
  if (!request) return { id: randomUUID(), replay: false };
  const db = getDb();
  db.prepare("DELETE FROM catalog_creates WHERE expires <= unixepoch()").run();
  const key = digest([kind, request.subject, request.key]);
  const fingerprint = digest(input);
  const previous = db.prepare("SELECT fingerprint, record_id FROM catalog_creates WHERE key = ?").get(key);
  if (previous) {
    if (previous.fingerprint !== fingerprint) {
      throw new ApiError(409, "request_changed", "此请求已提交，请刷新核对后再编辑");
    }
    return { id: String(previous.record_id), replay: true };
  }
  const id = randomUUID();
  db.prepare("INSERT INTO catalog_creates VALUES (?, ?, ?, unixepoch() + 86400)").run(key, fingerprint, id);
  return { id, replay: false };
}

export function createGroup(input: z.infer<typeof newGroup>, request?: CreateRequest): Group {
  return transaction(getDb(), () => {
    const { id, replay } = createId("group", input, request);
    if (replay) return findGroup(id);
    const group = { ...input, ...newRecord(id), sortOrder: input.sortOrder ?? nextGroupOrder() };
    writeGroup(group);
    return group;
  });
}

export function updateGroup(id: string, input: z.infer<typeof editGroup>): Group {
  return transaction(getDb(), () => {
    const group = { ...findGroup(id), ...input, updatedAt: new Date().toISOString() };
    writeGroup(group);
    return group;
  });
}

function generation() {
  return Number(getDb().prepare("SELECT generation FROM catalog_version").get()!.generation);
}

function checkGeneration(expected?: number) {
  if (expected !== undefined && generation() !== expected) {
    throw new ApiError(409, "catalog_restored", "导航已恢复，旧删除操作已取消，请刷新后重试");
  }
}

export function deleteGroup(id: string, onlyIfEmpty = false, subject?: string, expectedIds?: string[], version?: number): void {
  const db = getDb();
  transaction(db, () => {
    checkGeneration(version);
    if (onlyIfEmpty && db.prepare("SELECT 1 FROM apps WHERE group_id = ? LIMIT 1").get(id)) {
      throw new ApiError(409, "group_not_empty", "分组已有项目，已取消删除。请检查内容后重新确认。");
    }
    if (subject !== undefined && db.prepare(`
      SELECT 1 FROM apps WHERE group_id = ? AND NOT ${allowsGroupMember} LIMIT 1
    `).get(id, subject)) {
      throw new ApiError(403, "forbidden", "只有初始化管理员可以删除此分组");
    }
    if (expectedIds) {
      const members = db.prepare("SELECT id FROM apps WHERE group_id = ?").all(id);
      const ids = new Set(expectedIds);
      if (members.length !== ids.size || members.some((row) => !ids.has(String(row.id)))) {
        throw new ApiError(409, "members_changed", "分组项目已变化，删除已取消。请核对最新清单后重新确认。");
      }
    }
    if (!db.prepare("DELETE FROM groups WHERE id = ?").run(id).changes) throw notFound("Group");
  });
}

export function createApp(input: z.infer<typeof newApp>, request?: CreateRequest, subject?: string): App {
  return transaction(getDb(), () => {
    const { id, replay } = createId("app", input, request);
    if (replay) return findApp(id, subject);
    const { newOidcClient, ...fields } = input;
    findGroup(fields.groupId);
    validateAccessGroups(fields.allowedGroupIds);
    const app = appSchema.parse({ ...fields, ...newRecord(id), sortOrder: fields.sortOrder ?? nextAppOrder(fields.groupId) });
    return saveApp(app, newOidcClient, fields.allowedGroupIds === undefined);
  });
}

export function updateApp(id: string, input: z.infer<typeof editApp>, subject?: string): App {
  return transaction(getDb(), () => {
    const { newOidcClient, oidcClientId, ...fields } = input;
    const current = findApp(id, subject);
    const groupId = fields.groupId ?? current.groupId;
    if (groupId !== current.groupId) findGroup(groupId);
    validateAccessGroups(fields.allowedGroupIds);
    const sortOrder = fields.sortOrder ?? (groupId === current.groupId ? current.sortOrder : nextAppOrder(groupId));
    const clientId = oidcClientId === undefined && !newOidcClient ? current.oidcClientId : oidcClientId;
    const app = appSchema.parse({
      ...current, ...fields, sortOrder, updatedAt: new Date().toISOString(),
      oidcClientId: clientId,
      ssoEnabled: oidcClientId === null ? false : fields.ssoEnabled ?? current.ssoEnabled,
    });
    const changedClient = oidcClientId !== undefined && oidcClientId !== current.oidcClientId;
    return saveApp(app, newOidcClient, changedClient && fields.allowedGroupIds === undefined);
  });
}

export function deleteApp(id: string, subject?: string, version?: number): void {
  const db = getDb();
  transaction(db, () => {
    checkGeneration(version);
    findApp(id, subject);
    db.prepare("DELETE FROM apps WHERE id = ?").run(id);
  });
}

export function registerClientForApp(appId: string, input: ClientInput) {
  return transaction(getDb(), () => {
    const app = findApp(appId);
    if (app.oidcClientId) throw new ApiError(409, "app_already_linked", "项目已绑定客户端");
    const client = registerClient(input);
    saveApp({ ...app, oidcClientId: client.clientId, updatedAt: new Date().toISOString() });
    return { ...client, allowedGroupIds: app.allowedGroupIds ?? null };
  });
}

function assertUniqueIds(items: { id: string }[]): void {
  if (new Set(items.map(({ id }) => id)).size !== items.length) {
    throw new ApiError(400, "duplicate_id", "提交数据中包含重复的 ID");
  }
}

function applyOrder<T extends { id: string; sortOrder: number; updatedAt: string }>(
  current: T[],
  ordered: T[],
  write: (record: T) => void,
) {
  const moved = new Set(ordered.map(({ id }) => id));
  const remaining = current.filter(({ id }) => !moved.has(id));
  const positions = new Map(ordered.map((item) => [item.sortOrder, item]));
  const total = remaining.length + ordered.length;
  if (positions.size !== ordered.length || ordered.some(({ sortOrder }) => sortOrder >= total)) {
    throw new ApiError(400, "invalid_order", "排序位置无效，请刷新页面后重试");
  }

  const now = new Date().toISOString();
  let cursor = 0;
  for (let index = 0; index < total; index++) {
    const movedItem = positions.get(index);
    const item = movedItem ?? remaining[cursor++];
    if (movedItem || item.sortOrder !== index) write({ ...item, sortOrder: index, updatedAt: now });
  }
}

function positionBefore(records: { id: string }[], move: { id: string; beforeId: string | null }): number {
  const index = insertionIndex(records.map((record) => record.id), move.id, move.beforeId);
  if (index < 0) throw new ApiError(409, "order_changed", "排序目标已变更，请刷新后重试");
  return index;
}

export function reorderGroups(items: z.infer<typeof groupOrder>["items"]): Group[] {
  assertUniqueIds(items);
  return transaction(getDb(), () => {
    const groups = listGroups();
    const ordered = items.map((item) => ({
      ...findGroup(item.id),
      sortOrder: "sortOrder" in item ? item.sortOrder : positionBefore(groups, item),
    }));
    applyOrder(groups, ordered, writeGroup);
    return listGroups();
  });
}

export function reorderApps(items: z.infer<typeof appOrder>["items"], subject?: string): App[] {
  assertUniqueIds(items);
  return transaction(getDb(), () => {
    const affected = new Map<string, App[]>();
    const moved = new Set(items.map(({ id }) => id));
    for (const item of items) {
      const app = findApp(item.id, subject);
      const groupId = item.groupId ?? app.groupId;
      if (!affected.has(app.groupId)) affected.set(app.groupId, []);
      if (!affected.has(groupId)) {
        findGroup(groupId);
        affected.set(groupId, []);
      }
      if (!("sortOrder" in item) && item.beforeId !== null) findApp(item.beforeId, subject);
      const sortOrder = "sortOrder" in item ? item.sortOrder : positionBefore(listApps(groupId), item);
      affected.get(groupId)!.push({ ...app, groupId, sortOrder });
    }
    for (const [groupId, ordered] of affected) {
      const remaining = listApps(groupId).filter(({ id }) => !moved.has(id));
      applyOrder(remaining, ordered, writeApp);
    }
    return listApps(undefined, subject);
  });
}

export function getSettings(): Settings {
  const rows = getDb().prepare("SELECT key, value FROM settings").all();
  const settings = Object.fromEntries(rows.map(({ key, value }) => [String(key), JSON.parse(String(value))]));
  return settingsSchema.parse({ ...defaultSettings, ...settings });
}

function writeSettings(input: Partial<Settings>): void {
  const update = getDb().prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [key, value] of Object.entries(input)) update.run(key, JSON.stringify(value));
}

export function updateSettings(input: Partial<Settings>): Settings {
  return transaction(getDb(), () => {
    writeSettings(input);
    return getSettings();
  });
}

export function readDashboard(subject?: string) {
  return transaction(getDb(), () => {
    const appsByGroup = new Map<string, App[]>();
    for (const app of listApps(undefined, subject)) {
      const list = appsByGroup.get(app.groupId) ?? [];
      list.push(app);
      appsByGroup.set(app.groupId, list);
    }
    const groups = listGroups().map((group) => ({ ...group, apps: appsByGroup.get(group.id) ?? [] }));
    return { settings: getSettings(), groups, generation: generation() };
  }, false);
}

export function exportBackup(): Backup {
  return transaction(getDb(), () => ({
    version: 1,
    exportedAt: new Date().toISOString(),
    groups: listGroups(),
    apps: listApps().map(({ oidcVerifiedAt: _verifiedAt, ...app }) => app),
    settings: getSettings(),
  }), false);
}

type ImportOptions = { token?: string; allowWiderAccess?: boolean };

function summarize(current: Map<string, unknown>, items: { id: string }[], mode: ImportMode) {
  const updated = items.filter(({ id }) => current.has(id)).length;
  return { added: items.length - updated, updated, removed: mode === "replace" ? current.size - updated : 0 };
}

const settingLabels: Record<keyof Settings, string> = {
  siteTitle: "站点标题", siteSubtitle: "副标题", passBrandName: "认证品牌",
  defaultTheme: "默认主题", showHealthStatus: "显示健康检查", healthCheckIntervalSec: "探测间隔（秒）",
};

function planImport(mode: ImportMode, backup: Backup) {
  assertUniqueIds(backup.groups);
  assertUniqueIds(backup.apps);
  const replacing = mode === "replace";
  const currentApps = new Map(listApps().map((app) => [app.id, app]));
  const currentGroups = new Map(listGroups().map((group) => [group.id, group]));
  const settings = getSettings();
  const clients = new Map(listClientOptions().map((client) => [client.clientId, client]));
  const directory = new Map(getDb().prepare("SELECT id, name FROM directory_groups ORDER BY id").all()
    .map((row) => [String(row.id), String(row.name)]));
  const preview: ImportPreview = {
    token: digest([mode, backup, generation(), [...currentApps.values()], [...currentGroups.values()],
      settings, [...clients.values()], [...directory]]),
    apps: summarize(currentApps, backup.apps, mode),
    groups: summarize(currentGroups, backup.groups, mode),
    settings: replacing ? (Object.keys(settings) as (keyof Settings)[])
      .filter((key) => settings[key] !== backup.settings[key])
      .map((key) => `${settingLabels[key]} · ${JSON.stringify(settings[key])} → ${JSON.stringify(backup.settings[key])}`) : [],
    warnings: [], bindings: [], permissions: [], widened: [],
  };
  const validGroups = new Set(backup.groups.map(({ id }) => id));
  if (!replacing) for (const id of currentGroups.keys()) validGroups.add(id);
  const bound = new Set<string>();
  const describe = (ids: string[] | null) => ids === null ? "全部登录用户" :
    ids.length ? ids.map((id) => directory.get(id) ?? id).join("、") : "仅管理员";
  function compare(label: string, before: string[] | null, after: string[] | null) {
    if (encodeGroupIds(before) === encodeGroupIds(after)) return;
    const wider = before !== null && (after === null || after.some((id) => !before.includes(id)));
    (wider ? preview.widened : preview.permissions).push(`${label} · ${describe(before)} → ${describe(after)}`);
  }
  const apps = backup.apps.map((app) => {
    if (!validGroups.has(app.groupId)) throw new ApiError(400, "invalid_backup", "备份中存在无效的分组引用");
    const current = currentApps.get(app.id);
    const preserve = !replacing && current;
    const requested = preserve || app.oidcClientId === undefined ? current?.oidcClientId : app.oidcClientId;
    let client = requested ? clients.get(requested) : undefined;
    if (app.oidcClientId && !clients.has(app.oidcClientId)) {
      preview.warnings.push(`${app.name} 缺少客户端 ${app.oidcClientId}，跳过该绑定`);
    }
    if (client && !replacing && client.appId && client.appId !== app.id) {
      preview.warnings.push(`${app.name} 的客户端 ${client.clientId} 已被占用，跳过该绑定`);
      client = undefined;
    }
    const missing = app.allowedGroupIds?.filter((id) => !directory.has(id));
    if (missing?.length) preview.warnings.push(`${app.name} 缺少用户组 ${missing.join("、")}，跳过这些组`);
    let ids = preserve || app.allowedGroupIds === undefined
      ? current?.allowedGroupIds ?? null
      : app.allowedGroupIds?.filter((id) => directory.has(id)) ?? null;
    if (client && !current && (!replacing || app.allowedGroupIds === undefined)) {
      const clientIds = client.allowedGroupIds;
      const requestedIds = ids;
      if (requestedIds !== null && (clientIds === null || clientIds.some((id) => !requestedIds.includes(id)))) {
        preview.warnings.push(`${app.name} 的客户端权限超出快照范围，保留卡片限制并跳过绑定`);
        client = undefined;
      } else {
        ids = clientIds;
      }
    }
    if (client && bound.has(client.clientId)) throw new ApiError(400, "invalid_backup", "备份中有重复的客户端绑定");
    if (client) bound.add(client.clientId);
    if (current) compare(app.name, current.allowedGroupIds ?? null, ids);
    if (client) compare("客户端 " + client.name, client.allowedGroupIds, ids);
    const clientId = client?.clientId ?? null;
    if ((current?.oidcClientId ?? null) !== clientId) {
      preview.bindings.push(`${app.name} · ${current?.oidcClientId ?? "未绑定"} → ${clientId ?? "未绑定"}`);
    }
    return {
      ...app, aliases: app.aliases ?? current?.aliases ?? "", oidcClientId: clientId, allowedGroupIds: ids,
      ssoLoginUrl: app.ssoLoginUrl === undefined ? current?.ssoLoginUrl : app.ssoLoginUrl,
      ssoEnabled: preserve ? current.ssoEnabled : app.ssoEnabled,
    };
  });
  if (replacing) {
    const retained = new Set(apps.map((app) => app.id));
    for (const app of currentApps.values()) {
      if (app.oidcClientId && !retained.has(app.id)) preview.bindings.push(`${app.name} 将解除绑定 ${app.oidcClientId}`);
    }
  }
  return { preview, apps };
}

export function previewBackup(mode: ImportMode, backup: Backup) {
  return transaction(getDb(), () => planImport(mode, backup).preview, false);
}

export function importBackup(mode: ImportMode, backup: Backup, options: ImportOptions = {}) {
  const db = getDb();
  return transaction(db, () => {
    const { preview, apps } = planImport(mode, backup);
    if ((options.token !== undefined || mode === "replace") && options.token !== preview.token) {
      throw new ApiError(409, "preview_changed", "请重新预览最新数据后确认导入");
    }
    if (preview.widened.length && !options.allowWiderAccess) {
      throw new ApiError(409, "access_confirmation", "请单独确认放宽访问权限");
    }
    if (mode === "replace") {
      db.exec("DELETE FROM groups; DELETE FROM settings;");
      writeSettings(backup.settings);
    }
    for (const group of backup.groups) writeGroup(group);
    for (const app of apps) {
      // A merge must never mutate client grants, even if older data was out of sync.
      if (mode === "merge") writeApp({ ...app, ssoEnabled: Boolean(app.oidcClientId) || app.ssoEnabled });
      else saveApp(app);
    }
    db.exec("UPDATE catalog_version SET generation = generation + 1");
    return { mode, groups: backup.groups.length, apps: apps.length };
  });
}
