import type { PortalGroup } from "@/lib/portal-types";

export function insertionIndex(ids: string[], movingId: string, destination: number | string | null): number {
  const remaining = ids.filter((id) => id !== movingId);
  if (typeof destination === "number") return Math.max(0, Math.min(destination, remaining.length));
  return destination === null ? remaining.length : remaining.indexOf(destination);
}

export function reorderIndex(ids: string[], movingId: string, beforeId: string | null): number | null {
  const index = insertionIndex(ids, movingId, beforeId);
  return index < 0 || index === ids.indexOf(movingId) ? null : index;
}

export function adjacentIndex(ids: string[], id: string, offset: -1 | 1): number | null {
  const index = ids.indexOf(id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= ids.length) return null;
  return target;
}

// null appends to the group. An unavailable arrow has no destination.
export function adjacentBeforeId(ids: string[], id: string, offset: -1 | 1): string | null | undefined {
  const target = adjacentIndex(ids, id, offset);
  if (target === null) return undefined;
  return offset === -1 ? ids[target] : ids[target + 1] ?? null;
}

export function applyGroupReorder(groups: PortalGroup[], id: string, destination: number | string | null): PortalGroup[] {
  const current = groups.find((group) => group.id === id);
  const index = insertionIndex(groups.map((group) => group.id), id, destination);
  if (!current || index < 0) return groups;
  const remaining = groups.filter((group) => group.id !== id);
  remaining.splice(index, 0, current);
  return remaining.map((group, index) => ({ ...group, sortOrder: index }));
}

export function applyAppReorder(
  groups: PortalGroup[],
  appId: string,
  targetGroupId: string,
  destination: number | string | null,
): PortalGroup[] {
  let moving = null as PortalGroup["apps"][number] | null;
  for (const group of groups) {
    const found = group.apps.find((app) => app.id === appId);
    if (found) {
      moving = { ...found, groupId: targetGroupId };
      break;
    }
  }
  const target = groups.find((group) => group.id === targetGroupId);
  if (!moving || !target) return groups;
  const index = insertionIndex(target.apps.map((app) => app.id), appId, destination);
  if (index < 0) return groups;
  const item = moving;
  return groups.map((group) => {
    const without = group.apps.filter((app) => app.id !== appId);
    if (group.id !== targetGroupId) {
      if (without.length === group.apps.length) return group;
      return { ...group, apps: without.map((app, index) => ({ ...app, sortOrder: index })) };
    }
    without.splice(index, 0, item);
    return { ...group, apps: without.map((app, index) => ({ ...app, sortOrder: index })) };
  });
}
