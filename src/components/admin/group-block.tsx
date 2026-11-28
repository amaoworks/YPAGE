"use client";

import type { DragEvent, RefObject } from "react";
import { ArrowRightLeft, ChevronDown, ChevronUp, GripVertical, Pencil, Trash2 } from "lucide-react";
import type { App } from "@/lib/db/schema";
import type { PortalGroup, Probe } from "@/lib/portal-types";
import { appHost, formatGroupIcon, probeLabel, probeTitle, probeTone } from "@/lib/view";
import { AppIcon } from "@/components/app-icon";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/action-menu";
import { Switch } from "@/components/ui/switch";
import type { DragState, OverState } from "./use-drag-reorder";

export function GroupBlock({
  group,
  groupIndex,
  allGroups,
  showHealthStatus,
  statuses,
  pendingKey,
  drag,
  over,
  dragRef,
  onStartDrag,
  onFinishDrag,
  onMarkOver,
  onDropGroup,
  onDropApp,
  onMoveGroup,
  onMoveApp,
  onMoveAppToGroup,
  onPatchApp,
  onAddApp,
  onEditGroup,
  onDeleteGroup,
  onEditApp,
  onDeleteApp,
}: {
  group: PortalGroup;
  groupIndex: number;
  allGroups: PortalGroup[];
  showHealthStatus: boolean;
  statuses: Map<string, Probe>;
  pendingKey: string | null;
  drag: DragState | null;
  over: OverState | null;
  dragRef: RefObject<DragState | null>;
  onStartDrag: (event: DragEvent<HTMLElement>, next: DragState) => void;
  onFinishDrag: () => void;
  onMarkOver: (next: OverState) => void;
  onDropGroup: (beforeId: string | null) => void;
  onDropApp: (groupId: string, beforeId: string | null) => void;
  onMoveGroup: (id: string, offset: -1 | 1) => void;
  onMoveApp: (group: PortalGroup, id: string, offset: -1 | 1) => void;
  onMoveAppToGroup: (appId: string, targetGroupId: string) => void;
  onPatchApp: (id: string, key: string, body: { ssoEnabled?: boolean; healthCheckEnabled?: boolean }) => void;
  onAddApp: (groupId: string) => void;
  onEditGroup: (group: PortalGroup) => void;
  onDeleteGroup: (group: PortalGroup) => void;
  onEditApp: (app: App, groupId: string) => void;
  onDeleteApp: (app: App) => void;
}) {
  const groupIcon = formatGroupIcon(group.icon);
  const isDraggingGroup = drag?.kind === "group" && drag.id === group.id;
  const otherGroups = allGroups.filter((item) => item.id !== group.id);

  const groupMenuItems: ActionMenuItem[] = [
    {
      key: "edit",
      label: "编辑分组",
      icon: <Pencil size={13} strokeWidth={1.75} />,
      onSelect: () => onEditGroup(group),
    },
    {
      key: "delete",
      label: "删除分组",
      icon: <Trash2 size={13} strokeWidth={1.75} />,
      danger: true,
      dividerBefore: true,
      onSelect: () => onDeleteGroup(group),
    },
  ];

  return (
    <section
      className={[
        "group-block",
        isDraggingGroup ? "dragging" : "",
        over?.kind === "group" && over.beforeId === group.id ? "insert-before" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onDragOver={(event) => {
        if (dragRef.current?.kind !== "group") return;
        event.preventDefault();
        onMarkOver({ kind: "group", beforeId: group.id });
      }}
      onDrop={(event) => {
        if (dragRef.current?.kind !== "group") return;
        event.preventDefault();
        onDropGroup(group.id);
      }}
    >
      <div className="group-head">
        <div className="group-head-meta">
          <button
            type="button"
            className="drag-handle grip"
            draggable
            aria-label={`拖拽分组 ${group.name}`}
            onDragStart={(event) => onStartDrag(event, { kind: "group", id: group.id })}
            onDragEnd={onFinishDrag}
          >
            <GripVertical size={14} strokeWidth={1.75} />
          </button>
          <div>
            <h2 className="group-title">
              {groupIcon ? `${groupIcon} ` : ""}
              {group.name}
            </h2>
            {group.description ? <p className="group-desc">{group.description}</p> : null}
          </div>
        </div>
        <span className="section-actions">
          <span className="group-count">{group.apps.length} 个项目</span>
          <button type="button" className="text-btn" onClick={() => onAddApp(group.id)}>
            添加项目
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="上移分组"
            disabled={groupIndex === 0}
            onClick={() => onMoveGroup(group.id, -1)}
          >
            <ChevronUp size={14} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="下移分组"
            disabled={groupIndex === allGroups.length - 1}
            onClick={() => onMoveGroup(group.id, 1)}
          >
            <ChevronDown size={14} strokeWidth={1.75} />
          </button>
          <ActionMenu label={`分组「${group.name}」更多操作`} items={groupMenuItems} />
        </span>
      </div>

      {group.apps.length > 0 ? (
        group.apps.map((app, appIndex) => {
          const probe = statuses.get(app.id);
          const isDraggingApp = drag?.kind === "app" && drag.id === app.id;
          const isInsertBefore = over?.kind === "app" && over.groupId === group.id && over.beforeId === app.id;
          const rowClass = ["app-row", isDraggingApp ? "dragging" : "", isInsertBefore ? "insert-before" : ""]
            .filter(Boolean)
            .join(" ");

          const appMenuItems: ActionMenuItem[] = [
            {
              key: "edit",
              label: "编辑项目",
              icon: <Pencil size={13} strokeWidth={1.75} />,
              onSelect: () => onEditApp(app, group.id),
            },
            ...otherGroups.map((target, index) => ({
              key: `move-${target.id}`,
              label: `移至「${target.name}」`,
              icon: <ArrowRightLeft size={13} strokeWidth={1.75} />,
              dividerBefore: index === 0,
              onSelect: () => onMoveAppToGroup(app.id, target.id),
            })),
            {
              key: "delete",
              label: "删除项目",
              icon: <Trash2 size={13} strokeWidth={1.75} />,
              danger: true,
              dividerBefore: true,
              onSelect: () => onDeleteApp(app),
            },
          ];

          return (
            <div
              key={app.id}
              className={rowClass}
              onDragOver={(event) => {
                if (dragRef.current?.kind !== "app") return;
                event.preventDefault();
                onMarkOver({ kind: "app", groupId: group.id, beforeId: app.id });
              }}
              onDrop={(event) => {
                if (dragRef.current?.kind !== "app") return;
                event.preventDefault();
                onDropApp(group.id, app.id);
              }}
            >
              <div className="name-cell">
                <button
                  type="button"
                  className="drag-handle grip"
                  draggable
                  aria-label={`拖拽项目 ${app.name}`}
                  onDragStart={(event) => onStartDrag(event, { kind: "app", id: app.id })}
                  onDragEnd={onFinishDrag}
                >
                  <GripVertical size={14} strokeWidth={1.75} />
                </button>
                <AppIcon app={app} size={18} />
                <button type="button" className="app-name" onClick={() => onEditApp(app, group.id)}>
                  {app.name}
                </button>
              </div>
              <a
                className="domain"
                href={app.url}
                target={app.openInNewTab ? "_blank" : undefined}
                rel={app.openInNewTab ? "noopener noreferrer" : undefined}
              >
                {appHost(app.url)}
              </a>
              <div className="row-switch">
                <span>SSO</span>
                <Switch
                  checked={app.ssoEnabled}
                  label={`${app.name} SSO`}
                  disabled={pendingKey === `${app.id}:sso`}
                  onChange={(checked) => onPatchApp(app.id, `${app.id}:sso`, { ssoEnabled: checked })}
                />
              </div>
              <div className="row-probe">
                <span className="row-label">探测</span>
                <Switch
                  checked={app.healthCheckEnabled}
                  label={`${app.name} 健康检查`}
                  disabled={pendingKey === `${app.id}:health`}
                  onChange={(checked) => onPatchApp(app.id, `${app.id}:health`, { healthCheckEnabled: checked })}
                />
                {showHealthStatus && app.healthCheckEnabled ? (
                  <span className="tag-mono" title={probeTitle(probe)}>
                    <span className={`dot ${probeTone(probe)}`} />
                    {probeLabel(probe)}
                  </span>
                ) : null}
              </div>
              <span className="section-actions">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="上移项目"
                  disabled={appIndex === 0}
                  onClick={() => onMoveApp(group, app.id, -1)}
                >
                  <ChevronUp size={14} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="下移项目"
                  disabled={appIndex === group.apps.length - 1}
                  onClick={() => onMoveApp(group, app.id, 1)}
                >
                  <ChevronDown size={14} strokeWidth={1.75} />
                </button>
                <ActionMenu label={`项目「${app.name}」更多操作`} items={appMenuItems} />
              </span>
            </div>
          );
        })
      ) : drag?.kind !== "app" ? (
        <div className="group-empty">
          <span>此分组还没有项目。</span>
          <button type="button" className="text-btn" onClick={() => onAddApp(group.id)}>
            添加项目
          </button>
        </div>
      ) : null}

      {drag?.kind === "app" ? (
        <div
          className={over?.kind === "app" && over.groupId === group.id && over.beforeId === null ? "drop-end active" : "drop-end"}
          onDragOver={(event) => {
            event.preventDefault();
            onMarkOver({ kind: "app", groupId: group.id, beforeId: null });
          }}
          onDrop={(event) => {
            event.preventDefault();
            onDropApp(group.id, null);
          }}
        >
          放到「{group.name}」末尾
        </div>
      ) : null}
    </section>
  );
}
