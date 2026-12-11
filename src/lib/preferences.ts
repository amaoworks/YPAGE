import { z } from "zod";
import { catalogSubject } from "./catalog-access";
import { getDb, transaction } from "./db/index";
import { recordId } from "./db/schema";
import { listApps, listGroups } from "./db/store";
import { ApiError } from "./http/api";
import type { PortalGroup, PortalPreferences, PortalUser } from "./portal-types";

export const preferenceInput = z.union([
  z.strictObject({ appId: recordId, pinned: z.boolean() }),
  z.strictObject({ defaultGroupId: recordId.nullable() }),
  z.strictObject({ importPinnedIds: z.array(recordId) }),
]);

export type PreferenceInput = z.infer<typeof preferenceInput>;

function storedPreferences(subject: string): PortalPreferences {
  const row = getDb().prepare("SELECT pinned_ids, default_group_id FROM portal_preferences WHERE subject = ?")
    .get(subject) as { pinned_ids: string; default_group_id: string | null } | undefined;
  return row ? { pinnedIds: JSON.parse(row.pinned_ids), defaultGroupId: row.default_group_id } :
    { pinnedIds: [], defaultGroupId: null };
}

function visiblePreferences(preferences: PortalPreferences, appIds: Set<string>, groupIds: Set<string>): PortalPreferences {
  return {
    pinnedIds: preferences.pinnedIds.filter((id) => appIds.has(id)),
    defaultGroupId: preferences.defaultGroupId && groupIds.has(preferences.defaultGroupId) ? preferences.defaultGroupId : null,
  };
}

export function readPreferences(subject: string, groups: PortalGroup[]): PortalPreferences {
  return visiblePreferences(
    storedPreferences(subject),
    new Set(groups.flatMap((group) => group.apps.map(({ id }) => id))),
    new Set(groups.map(({ id }) => id)),
  );
}

export function updatePreferences(user: PortalUser, input: PreferenceInput): PortalPreferences {
  const db = getDb();
  return transaction(db, () => {
    const appIds = new Set(listApps(undefined, catalogSubject(user)).map(({ id }) => id));
    const groupIds = new Set(listGroups().map(({ id }) => id));
    const preferences = storedPreferences(user.sub);
    const pins = new Set(preferences.pinnedIds);
    if ("appId" in input) {
      if (input.pinned && !appIds.has(input.appId)) {
        throw new ApiError(404, "not_found", "项目不存在");
      }
      if (input.pinned) pins.add(input.appId);
      else pins.delete(input.appId);
    } else if ("defaultGroupId" in input) {
      if (input.defaultGroupId !== null && !groupIds.has(input.defaultGroupId)) {
        throw new ApiError(404, "not_found", "分组不存在");
      }
      preferences.defaultGroupId = input.defaultGroupId;
    } else {
      for (const id of input.importPinnedIds) {
        if (appIds.has(id)) pins.add(id);
      }
    }
    preferences.pinnedIds = [...pins];
    db.prepare(`
      INSERT INTO portal_preferences (subject, pinned_ids, default_group_id) VALUES (?, ?, ?)
      ON CONFLICT(subject) DO UPDATE SET pinned_ids = excluded.pinned_ids, default_group_id = excluded.default_group_id
    `).run(user.sub, JSON.stringify(preferences.pinnedIds), preferences.defaultGroupId);
    return visiblePreferences(preferences, appIds, groupIds);
  });
}
