"use client";

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { FolderPlus, Plus, Search, X } from "lucide-react";
import { apiSend } from "@/lib/client/api";
import { searchApps } from "@/lib/search";
import { useCatalogEditor } from "@/components/catalog-editors";
import { usePortal } from "@/components/portal-context";
import { BackupPanel } from "./backup-panel";
import { ConfirmDialog, type ConfirmState } from "./confirm-dialog";
import { GroupBlock } from "./group-block";
import { SettingsForm } from "./settings-form";
import { useDragReorder } from "./use-drag-reorder";
import { UsersPanel } from "./users-panel";

export type AdminTab = "catalog" | "settings" | "users" | "backup";

export function AdminView({
  initialTab = "catalog",
}: {
  initialTab?: AdminTab;
}) {
  const { data, setData, refresh, notify, statuses } = usePortal();
  const { canManageSite, isOwner } = data.access;
  const { openGroupEditor, openAppEditor, deleteGroup, deleteApp } = useCatalogEditor();
  const tabs: { id: AdminTab; label: string }[] = [
    { id: "catalog", label: "导航内容" },
    ...(canManageSite ? [{ id: "settings" as const, label: "站点设置" }] : []),
    ...(isOwner ? [{ id: "users" as const, label: "用户管理" }] : []),
    ...(canManageSite ? [{ id: "backup" as const, label: "备份恢复" }] : []),
  ];

  const validTab = (value: string | undefined): AdminTab =>
    tabs.some((item) => item.id === value) ? (value as AdminTab) : "catalog";

  const [activeTab, setActiveTab] = useState<AdminTab>(() => validTab(initialTab));
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const dnd = useDragReorder();

  useEffect(() => {
    const onPopState = () => {
      const next = new URLSearchParams(window.location.search).get("tab") ?? undefined;
      setActiveTab(validTab(next));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  });

  function selectTab(next: AdminTab) {
    setActiveTab(next);
    const url = new URL(window.location.href);
    if (next === "catalog") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  function handleTabKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const current = tabs.findIndex((item) => item.id === activeTab);
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (current + delta + tabs.length) % tabs.length;
    selectTab(tabs[nextIndex].id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  function toggleCollapse(groupId: string) {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  async function setHealthCheck(id: string, healthCheckEnabled: boolean) {
    setPendingKey(id);
    const body = { healthCheckEnabled };
    setData((current) => ({
      ...current,
      groups: current.groups.map((group) => ({
        ...group,
        apps: group.apps.map((app) => (app.id === id ? { ...app, ...body } : app)),
      })),
    }));
    try {
      await apiSend(`/api/apps/${id}`, "PATCH", body);
    } catch (error) {
      notify(error instanceof Error ? error.message : "更新失败", { tone: "error" });
      await refresh().catch(() => undefined);
    } finally {
      setPendingKey(null);
    }
  }

  const totalApps = useMemo(
    () => data.groups.reduce((sum, group) => sum + group.apps.length, 0),
    [data.groups],
  );
  const trimmedFilter = filterQuery.trim();
  const isFiltering = trimmedFilter.length > 0;
  const visibleGroups = useMemo(() => {
    if (!isFiltering) return data.groups;
    const matchedAppIds = new Set(searchApps(data.groups, trimmedFilter).map((hit) => hit.appId));
    const lower = trimmedFilter.toLowerCase();
    return data.groups
      .map((group) => {
        if (group.name.toLowerCase().includes(lower)) return group;
        return { ...group, apps: group.apps.filter((app) => matchedAppIds.has(app.id)) };
      })
      .filter((group) => group.apps.length > 0 || group.name.toLowerCase().includes(lower));
  }, [data.groups, isFiltering, trimmedFilter]);
  const matchedAppCount = useMemo(
    () => visibleGroups.reduce((sum, group) => sum + group.apps.length, 0),
    [visibleGroups],
  );

  if (!data.access.canEditCatalog) return <p className="page hint">当前账号拥有目录查看权限。</p>;
  const firstGroup = data.groups[0];

  return (
    <div className="page">
      <div className="panel admin-shell">
        <div className="panel-head">
          <div>
            <h1>管理中心</h1>
            {canManageSite ? <p className="kicker">管理分组卡片、站点设置、登录用户与 JSON 备份</p> : null}
          </div>
          {activeTab === "catalog" ? (
            <div className="h-controls">
              <button type="button" className="text-btn" onClick={() => openGroupEditor(null)}>
                <FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" />
                新建分组
              </button>
              <button
                type="button"
                className="inv-btn"
                disabled={!firstGroup}
                title={!firstGroup ? "请先创建一个分组" : undefined}
                onClick={() => firstGroup && openAppEditor({ app: null, groupId: firstGroup.id })}
              >
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                添加项目
              </button>
            </div>
          ) : null}
        </div>

        <div className="seg-tabs admin-tabs" role="tablist" aria-label="管理分类" onKeyDown={handleTabKey}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`admin-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              className={activeTab === tab.id ? "seg-tab active" : "seg-tab"}
              onClick={() => selectTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "catalog" ? (
          <div className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-catalog">
            {data.groups.length === 0 ? (
              <div className="group-block">
                <div className="group-empty">
                  <span>还没有分组。先新建一个分组，再登记项目。</span>
                  <button type="button" className="text-btn" onClick={() => openGroupEditor(null)}>
                    新建分组
                  </button>
                </div>
              </div>
            ) : (
              <div className="admin-filter-bar">
                <div className="admin-filter-input">
                  <Search size={15} strokeWidth={1.8} aria-hidden="true" />
                  <input
                    type="search"
                    value={filterQuery}
                    placeholder="筛选项目名称、域名或拼音…"
                    aria-label="筛选导航项目"
                    onChange={(event) => setFilterQuery(event.target.value)}
                  />
                  {isFiltering ? (
                    <button
                      type="button"
                      className="link-subtle"
                      aria-label="清除筛选"
                      onClick={() => setFilterQuery("")}
                    >
                      <X size={13} aria-hidden="true" />
                      清除
                    </button>
                  ) : null}
                </div>
                <span className="admin-filter-stat">
                  {isFiltering
                    ? `匹配 ${matchedAppCount} / ${totalApps} 个项目（筛选时暂停排序）`
                    : `共 ${data.groups.length} 个分组 · ${totalApps} 个项目`}
                </span>
              </div>
            )}

            {isFiltering && visibleGroups.length === 0 ? (
              <div className="group-block">
                <div className="group-empty">
                  <span>没有找到与「{trimmedFilter}」匹配的分组或项目。</span>
                  <button type="button" className="text-btn" onClick={() => setFilterQuery("")}>
                    清除筛选
                  </button>
                </div>
              </div>
            ) : null}

            {visibleGroups.map((group, groupIndex) => (
              <GroupBlock
                key={group.id}
                group={group}
                groupIndex={groupIndex}
                allGroups={data.groups}
                isFiltering={isFiltering}
                collapsed={!isFiltering && collapsedIds.has(group.id)}
                onToggleCollapse={() => toggleCollapse(group.id)}
                showHealthStatus={data.settings.showHealthStatus}
                statuses={statuses}
                pendingKey={pendingKey}
                drag={dnd.drag}
                over={dnd.over}
                dragRef={dnd.dragRef}
                onStartDrag={dnd.startDrag}
                onFinishDrag={dnd.finishDrag}
                onMarkOver={dnd.markOver}
                onDropGroup={dnd.dropGroup}
                onDropApp={dnd.dropApp}
                onMoveGroup={(id, offset) => void dnd.moveGroup(id, offset)}
                onMoveApp={(grp, id, offset) => void dnd.moveApp(grp, id, offset)}
                onMoveAppToGroup={(appId, targetGroupId) => void dnd.moveAppToGroup(appId, targetGroupId)}
                onSetHealthCheck={(id, enabled) => void setHealthCheck(id, enabled)}
                onAddApp={(groupId) => openAppEditor({ app: null, groupId })}
                onEditGroup={(grp) => openGroupEditor(grp)}
                onDeleteGroup={deleteGroup}
                onEditApp={(app, groupId) => openAppEditor({ app, groupId })}
                onDeleteApp={deleteApp}
              />
            ))}

            {!isFiltering && dnd.drag?.kind === "group" ? (
              <div
                className={dnd.over?.kind === "group" && dnd.over.beforeId === null ? "drop-end active" : "drop-end"}
                onDragOver={(event) => {
                  event.preventDefault();
                  dnd.markOver({ kind: "group", beforeId: null });
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  dnd.dropGroup(null);
                }}
              >
                放到全部分组末尾
              </div>
            ) : null}
          </div>
        ) : null}

        {canManageSite ? (
          <div hidden={activeTab !== "settings"} className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-settings">
            <SettingsForm />
          </div>
        ) : null}

        {activeTab === "users" && isOwner ? (
          <div className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-users">
            <UsersPanel onRequestConfirm={setConfirm} />
          </div>
        ) : null}

        {activeTab === "backup" && canManageSite ? (
          <div className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-backup">
            <BackupPanel />
          </div>
        ) : null}
      </div>

      {confirm ? (
        <ConfirmDialog
          confirm={confirm}
          onClose={() => setConfirm(null)}
          onError={(message) => notify(message, { tone: "error" })}
        />
      ) : null}
    </div>
  );
}
