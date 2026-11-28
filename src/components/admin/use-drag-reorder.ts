"use client";

import { useRef, useState, type DragEvent } from "react";
import { apiSend } from "@/lib/client/api";
import { adjacentIndex, applyAppReorder, applyGroupReorder, reorderIndex } from "@/lib/order";
import type { PortalGroup } from "@/lib/portal-types";
import { usePortal } from "@/components/shell";

export type DragState = { kind: "group" | "app"; id: string };
export type OverState =
  | { kind: "group"; beforeId: string | null }
  | { kind: "app"; groupId: string; beforeId: string | null };

function sameOver(left: OverState | null, right: OverState): boolean {
  if (!left || left.kind !== right.kind) return false;
  if (left.kind === "group" && right.kind === "group") return left.beforeId === right.beforeId;
  return (
    left.kind === "app" &&
    right.kind === "app" &&
    left.groupId === right.groupId &&
    left.beforeId === right.beforeId
  );
}

export function useDragReorder() {
  const { data, setData, refresh, notify } = usePortal();
  const [drag, setDrag] = useState<DragState | null>(null);
  const [over, setOver] = useState<OverState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const seqRef = useRef(0);

  function beginDrag(next: DragState) {
    dragRef.current = next;
    setDrag(next);
  }

  function finishDrag() {
    dragRef.current = null;
    setDrag(null);
    setOver(null);
  }

  function markOver(next: OverState) {
    setOver((current) => (sameOver(current, next) ? current : next));
  }

  function startDrag(event: DragEvent<HTMLElement>, next: DragState) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", next.id);
    beginDrag(next);
  }

  async function commitOptimistic(
    updater: (groups: PortalGroup[]) => PortalGroup[],
    work: () => Promise<void>,
    successMessage: string,
  ) {
    const seq = ++seqRef.current;
    setData((current) => ({ ...current, groups: updater(current.groups) }));
    try {
      await work();
      if (successMessage) notify(successMessage);
    } catch (error) {
      notify(error instanceof Error ? error.message : "排序保存失败", { tone: "error" });
      if (seq === seqRef.current) {
        await refresh().catch(() => undefined);
      }
    }
  }

  async function moveGroup(id: string, offset: -1 | 1) {
    const sortOrder = adjacentIndex(data.groups.map((group) => group.id), id, offset);
    if (sortOrder === null) return;
    await commitOptimistic(
      (groups) => applyGroupReorder(groups, id, sortOrder),
      () => apiSend("/api/groups/reorder", "PUT", { items: [{ id, sortOrder }] }),
      "",
    );
  }

  async function moveApp(group: PortalGroup, id: string, offset: -1 | 1) {
    const sortOrder = adjacentIndex(group.apps.map((app) => app.id), id, offset);
    if (sortOrder === null) return;
    await commitOptimistic(
      (groups) => applyAppReorder(groups, id, group.id, sortOrder),
      () => apiSend("/api/apps/reorder", "PUT", { items: [{ id, sortOrder }] }),
      "",
    );
  }

  async function moveAppToGroup(appId: string, targetGroupId: string) {
    const target = data.groups.find((group) => group.id === targetGroupId);
    if (!target) return;
    const sortOrder = target.apps.length;
    await commitOptimistic(
      (groups) => applyAppReorder(groups, appId, targetGroupId, sortOrder),
      () => apiSend("/api/apps/reorder", "PUT", { items: [{ id: appId, groupId: targetGroupId, sortOrder }] }),
      `已移至「${target.name}」`,
    );
  }

  function dropGroup(beforeId: string | null) {
    const current = dragRef.current;
    finishDrag();
    if (!current || current.kind !== "group") return;
    const sortOrder = reorderIndex(data.groups.map((group) => group.id), current.id, beforeId);
    if (sortOrder === null) return;
    void commitOptimistic(
      (groups) => applyGroupReorder(groups, current.id, sortOrder),
      () => apiSend("/api/groups/reorder", "PUT", { items: [{ id: current.id, sortOrder }] }),
      "分组顺序已更新",
    );
  }

  function dropApp(groupId: string, beforeId: string | null) {
    const current = dragRef.current;
    finishDrag();
    if (!current || current.kind !== "app") return;
    const group = data.groups.find((item) => item.id === groupId);
    if (!group) return;
    const sortOrder = reorderIndex(group.apps.map((app) => app.id), current.id, beforeId);
    if (sortOrder === null) return;
    const sameGroup = group.apps.some((app) => app.id === current.id);
    void commitOptimistic(
      (groups) => applyAppReorder(groups, current.id, groupId, sortOrder),
      () =>
        apiSend("/api/apps/reorder", "PUT", {
          items: [{ id: current.id, sortOrder, ...(sameGroup ? {} : { groupId }) }],
        }),
      "项目顺序已更新",
    );
  }

  return {
    drag,
    over,
    dragRef,
    startDrag,
    finishDrag,
    markOver,
    moveGroup,
    moveApp,
    moveAppToGroup,
    dropGroup,
    dropApp,
  };
}
