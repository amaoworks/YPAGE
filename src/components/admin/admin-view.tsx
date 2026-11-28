"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { App } from "@/lib/db/schema";
import { apiSend } from "@/lib/client/api";
import type { PortalGroup } from "@/lib/portal-types";
import { AppEditor, GroupEditor } from "@/components/editors";
import { usePortal } from "@/components/shell";
import { BackupPanel } from "./backup-panel";
import { ConfirmDialog, type ConfirmState } from "./confirm-dialog";
import { GroupBlock } from "./group-block";
import { SettingsForm } from "./settings-form";
import { useDragReorder } from "./use-drag-reorder";
import { UsersPanel } from "./users-panel";

export type AdminTab = "catalog" | "settings" | "users" | "backup";

type PendingDelete = {
  key: string;
  endpoint: string;
  timer: number;
};

export function AdminView({
  isOwner = false,
  initialTab = "catalog",
}: {
  isOwner?: boolean;
  initialTab?: AdminTab;
}) {
  const { data, setData, refresh, notify, statuses } = usePortal();
  const tabs: { id: AdminTab; label: string }[] = [
    { id: "catalog", label: "导航内容" },
    { id: "settings", label: "站点设置" },
    ...(isOwner ? [{ id: "users" as const, label: "用户管理" }] : []),
    { id: "backup", label: "备份恢复" },
  ];

  const validTab = (value: string | undefined): AdminTab =>
    tabs.some((item) => item.id === value) ? (value as AdminTab) : "catalog";

  const [activeTab, setActiveTab] = useState<AdminTab>(() => validTab(initialTab));
  const [editor, setEditor] = useState<
    { type: "group"; group: PortalGroup | null } | { type: "app"; app: App | null; groupId: string } | null
  >(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const pendingDeletes = useRef<Map<string, PendingDelete>>(new Map());
  const dnd = useDragReorder();

  useEffect(() => {
    const onPopState = () => {
      const next = new URLSearchParams(window.location.search).get("tab") ?? undefined;
      setActiveTab(validTab(next));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  });

  useEffect(() => {
    const flushAll = () => {
      for (const entry of pendingDeletes.current.values()) {
        window.clearTimeout(entry.timer);
        void fetch(entry.endpoint, { method: "DELETE", keepalive: true }).catch(() => undefined);
      }
      pendingDeletes.current.clear();
    };
    window.addEventListener("beforeunload", flushAll);
    return () => {
      window.removeEventListener("beforeunload", flushAll);
      flushAll();
    };
  }, []);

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

  async function patchApp(id: string, key: string, body: { ssoEnabled?: boolean; healthCheckEnabled?: boolean }) {
    setPendingKey(key);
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

  function scheduleUndoDelete(
    key: string,
    endpoint: string,
    label: string,
    removeFromGroups: (groups: PortalGroup[]) => PortalGroup[],
  ) {
    const snapshot = data.groups;
    setData((current) => ({ ...current, groups: removeFromGroups(current.groups) }));

    const timer = window.setTimeout(() => {
      pendingDeletes.current.delete(key);
      void apiSend(endpoint, "DELETE").catch(async (error) => {
        notify(error instanceof Error ? error.message : "删除失败", { tone: "error" });
        await refresh().catch(() => undefined);
      });
    }, 5000);

    pendingDeletes.current.set(key, { key, endpoint, timer });

    notify(`已删除「${label}」`, {
      duration: 5000,
      action: {
        label: "撤销",
        onClick: () => {
          const entry = pendingDeletes.current.get(key);
          if (!entry) return;
          window.clearTimeout(entry.timer);
          pendingDeletes.current.delete(key);
          setData((current) => ({ ...current, groups: snapshot }));
          notify(`已恢复「${label}」`);
        },
      },
    });
  }

  function askDeleteGroup(group: PortalGroup) {
    setEditor(null);
    if (group.apps.length === 0) {
      scheduleUndoDelete(
        `group:${group.id}`,
        `/api/groups/${group.id}`,
        group.name,
        (groups) => groups.filter((item) => item.id !== group.id),
      );
      return;
    }
    setConfirm({
      title: "删除分组",
      body: `删除「${group.name}」会同时删除其中 ${group.apps.length} 个项目。`,
      label: "删除分组",
      danger: true,
      run: async () => {
        await apiSend(`/api/groups/${group.id}`, "DELETE");
        await refresh();
        notify("分组已删除");
      },
    });
  }

  function askDeleteApp(app: App) {
    setEditor(null);
    scheduleUndoDelete(
      `app:${app.id}`,
      `/api/apps/${app.id}`,
      app.name,
      (groups) =>
        groups.map((group) => ({
          ...group,
          apps: group.apps.filter((item) => item.id !== app.id),
        })),
    );
  }

  const firstGroup = data.groups[0];

  return (
    <div className="page">
      <div className="panel admin-shell">
        <div className="panel-head">
          <div>
            <h1>管理中心</h1>
            <p className="kicker">管理分组卡片、站点设置、登录用户与 JSON 备份</p>
          </div>
          {activeTab === "catalog" ? (
            <div className="h-controls">
              <button type="button" className="text-btn" onClick={() => setEditor({ type: "group", group: null })}>
                新建分组
              </button>
              <button
                type="button"
                className="inv-btn"
                disabled={!firstGroup}
                title={!firstGroup ? "请先创建一个分组" : undefined}
                onClick={() => firstGroup && setEditor({ type: "app", app: null, groupId: firstGroup.id })}
              >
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
                  <button type="button" className="text-btn" onClick={() => setEditor({ type: "group", group: null })}>
                    新建分组
                  </button>
                </div>
              </div>
            ) : null}

            {data.groups.map((group, groupIndex) => (
              <GroupBlock
                key={group.id}
                group={group}
                groupIndex={groupIndex}
                allGroups={data.groups}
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
                onPatchApp={(id, key, body) => void patchApp(id, key, body)}
                onAddApp={(groupId) => setEditor({ type: "app", app: null, groupId })}
                onEditGroup={(grp) => setEditor({ type: "group", group: grp })}
                onDeleteGroup={askDeleteGroup}
                onEditApp={(app, groupId) => setEditor({ type: "app", app, groupId })}
                onDeleteApp={askDeleteApp}
              />
            ))}

            {dnd.drag?.kind === "group" ? (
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

        {activeTab === "settings" ? (
          <div className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-settings">
            <SettingsForm />
          </div>
        ) : null}

        {activeTab === "users" && isOwner ? (
          <div className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-users">
            <UsersPanel onRequestConfirm={setConfirm} />
          </div>
        ) : null}

        {activeTab === "backup" ? (
          <div className="admin-tab-body" role="tabpanel" aria-labelledby="admin-tab-backup">
            <BackupPanel onRequestConfirm={setConfirm} />
          </div>
        ) : null}
      </div>

      {editor?.type === "group" ? (
        <GroupEditor
          key={editor.group?.id ?? "new-group"}
          group={editor.group}
          onClose={() => setEditor(null)}
          onDelete={askDeleteGroup}
        />
      ) : null}

      {editor?.type === "app" ? (
        <AppEditor
          key={editor.app?.id ?? `new-app-${editor.groupId}`}
          app={editor.app}
          groupId={editor.groupId}
          groups={data.groups}
          onClose={() => setEditor(null)}
          onDelete={askDeleteApp}
        />
      ) : null}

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
