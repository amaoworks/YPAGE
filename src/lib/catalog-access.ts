import { devAuthBypass } from "./config";
import { getDb } from "./db/index";
import { isDirectoryOwner, managed } from "./installation";
import type { PortalAccess, PortalUser } from "./portal-types";

export function portalAccess(user: PortalUser | null): PortalAccess {
  const isOwner = isDirectoryOwner(user);
  const canManageSite = Boolean(user && (isOwner || !managed || devAuthBypass));
  const canEditCatalog = canManageSite || Boolean(user && getDb().prepare(
    "SELECT 1 FROM users WHERE id = ? AND disabled = 0 AND can_edit_catalog = 1",
  ).get(user.sub));
  return { isOwner, canEditCatalog, canManageSite };
}

export function catalogSubject(user: PortalUser): string | undefined {
  return isDirectoryOwner(user) || devAuthBypass ? undefined : user.sub;
}

// Both tables use NULL for unrestricted access and [] for administrators only.
export const allowsGroupMember = `(
  allowed_group_ids IS NULL OR EXISTS (
    SELECT 1 FROM json_each(allowed_group_ids) AS allowed
    JOIN directory_group_members AS member ON member.group_id = allowed.value
    WHERE member.user_id = ?
  )
)`;
