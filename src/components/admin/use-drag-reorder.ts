"use client";

import { useRef, useState, type DragEvent } from "react";
import { apiSend } from "@/lib/client/api";
import { adjacentBeforeId, applyAppReorder, applyGroupReorder, reorderIndex } from "@/lib/order";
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
  const saves = useRef(Promise.resolve());
  const needsRefresh = useRef(false);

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
    setData((current) => ({ ...current, groups: updater(current.groups) }));
    const save = saves.current.then(work).then(
      () => {
        if (successMessage) notify(successMessage);
      },
      (error: unknown) => {
        needsRefresh.current = true;
        notify(error instanceof Error ? error.message : "排序保存失败", { tone: "error" });
      },
    );
    saves.current = save;
    await save;
    if (save === saves.current && needsRefresh.current) {
      needsRefresh.current = false;
      await refresh().catch(() => undefined);
    }
  }

  function placeGroup(id: string, beforeId: string | null, message = "") {
    return commitOptimistic(
      (groups) => applyGroupReorder(groups, id, beforeId),
      () => apiSend("/api/groups/reorder", "PUT", { items: [{ id, beforeId }] }),
      message,
    );
  }

  function placeApp(id: string, target: PortalGroup, beforeId: string | null, message = "") {
    const sameGroup = target.apps.some((app) => app.id === id);
    const item = { id, beforeId, ...(sameGroup ? {} : { groupId: target.id }) };
    return commitOptimistic(
      (groups) => applyAppReorder(groups, id, target.id, beforeId),
      () => apiSend("/api/apps/reorder", "PUT", { items: [item] }),
      message,
    );
  }

  function moveGroup(id: string, offset: -1 | 1) {
    const beforeId = adjacentBeforeId(data.groups.map((group) => group.id), id, offset);
    if (beforeId !== undefined) return placeGroup(id, beforeId);
  }

  function moveApp(group: PortalGroup, id: string, offset: -1 | 1) {
    const beforeId = adjacentBeforeId(group.apps.map((app) => app.id), id, offset);
    if (beforeId !== undefined) return placeApp(id, group, beforeId);
  }

  function moveAppToGroup(appId: string, targetGroupId: string) {
    const target = data.groups.find((group) => group.id === targetGroupId);
    if (target) return placeApp(appId, target, null, `已移至「${target.name}」`);
  }

  function dropGroup(beforeId: string | null) {
    const current = dragRef.current;
    finishDrag();
    if (!current || current.kind !== "group") return;
    if (reorderIndex(data.groups.map((group) => group.id), current.id, beforeId) !== null) {
      void placeGroup(current.id, beforeId, "分组顺序已更新");
    }
  }

  function dropApp(groupId: string, beforeId: string | null) {
    const current = dragRef.current;
    finishDrag();
    if (!current || current.kind !== "app") return;
    const group = data.groups.find((item) => item.id === groupId);
    if (!group) return;
    if (reorderIndex(group.apps.map((app) => app.id), current.id, beforeId) !== null) {
      void placeApp(current.id, group, beforeId, "项目顺序已更新");
    }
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
