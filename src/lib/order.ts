import type { PortalGroup } from "@/lib/portal-types";

export function reorderIndex(ids: string[], dragId: string, beforeId: string | null): number | null {
  const without = ids.filter((id) => id !== dragId);
  const index = beforeId === null ? without.length : without.indexOf(beforeId);
  if (index < 0) return null;
  const next = without.slice();
  next.splice(index, 0, dragId);
  if (next.length === ids.length && next.every((id, position) => id === ids[position])) return null;
  return index;
}

export function adjacentIndex(ids: string[], id: string, offset: -1 | 1): number | null {
  const index = ids.indexOf(id);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= ids.length) return null;
  return target;
}

export function applyGroupReorder(groups: PortalGroup[], id: string, sortOrder: number): PortalGroup[] {
  const current = groups.find((group) => group.id === id);
  if (!current) return groups;
  const remaining = groups.filter((group) => group.id !== id);
  const clamped = Math.max(0, Math.min(sortOrder, remaining.length));
  remaining.splice(clamped, 0, current);
  return remaining.map((group, index) => ({ ...group, sortOrder: index }));
}

export function applyAppReorder(
  groups: PortalGroup[],
  appId: string,
  targetGroupId: string,
  sortOrder: number,
): PortalGroup[] {
  let moving = null as PortalGroup["apps"][number] | null;
  for (const group of groups) {
    const found = group.apps.find((app) => app.id === appId);
    if (found) {
      moving = { ...found, groupId: targetGroupId };
      break;
    }
  }
  if (!moving) return groups;
  const item = moving;
  return groups.map((group) => {
    const without = group.apps.filter((app) => app.id !== appId);
    if (group.id !== targetGroupId) {
      if (without.length === group.apps.length) return group;
      return { ...group, apps: without.map((app, index) => ({ ...app, sortOrder: index })) };
    }
    const clamped = Math.max(0, Math.min(sortOrder, without.length));
    without.splice(clamped, 0, item);
    return { ...group, apps: without.map((app, index) => ({ ...app, sortOrder: index })) };
  });
}
