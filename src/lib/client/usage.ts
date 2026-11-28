import type { App } from "@/lib/db/schema";

const PINNED_KEY = "ypage-pinned-v1";
const USAGE_KEY = "ypage-usage-v1";

export type UsageRecord = {
  count: number;
  lastUsed: number;
};

export type UsageMap = Record<string, UsageRecord>;

export function readPinnedIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PINNED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function writePinnedIds(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PINNED_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // Ignore storage quota or private mode errors.
  }
}

export function readUsageMap(): UsageMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(USAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean: UsageMap = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === "object" &&
        typeof (entry as UsageRecord).count === "number" &&
        typeof (entry as UsageRecord).lastUsed === "number"
      ) {
        clean[id] = { count: (entry as UsageRecord).count, lastUsed: (entry as UsageRecord).lastUsed };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function recordUsage(usage: UsageMap, appId: string, now = Date.now()): UsageMap {
  const prev = usage[appId];
  const next: UsageMap = {
    ...usage,
    [appId]: { count: (prev?.count ?? 0) + 1, lastUsed: now },
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(USAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors.
    }
  }
  return next;
}

export function clearUsageHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(USAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function selectQuickApps(
  apps: App[],
  pinnedIds: string[],
  usage: UsageMap,
  limit = 6,
): { app: App; pinned: boolean }[] {
  const byId = new Map(apps.map((app) => [app.id, app]));
  const result: { app: App; pinned: boolean }[] = [];
  const seen = new Set<string>();

  for (const id of pinnedIds) {
    const app = byId.get(id);
    if (app && !seen.has(id)) {
      seen.add(id);
      result.push({ app, pinned: true });
    }
  }

  const recentCandidates = apps
    .filter((app) => !seen.has(app.id) && usage[app.id]?.count > 0)
    .sort((left, right) => {
      const a = usage[left.id];
      const b = usage[right.id];
      return b.count - a.count || b.lastUsed - a.lastUsed;
    });

  for (const app of recentCandidates) {
    if (result.length >= limit) break;
    seen.add(app.id);
    result.push({ app, pinned: false });
  }

  return result;
}
