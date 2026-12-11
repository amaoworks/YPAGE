import { catalogSubject, portalAccess } from "@/lib/catalog-access";
import { publicOidc } from "@/lib/config";
import { readDashboard } from "@/lib/db/store";
import { listDirectoryGroups } from "@/lib/directory";
import { listClientOptions } from "@/lib/oidc/clients";
import type { PortalData, PortalUser } from "@/lib/portal-types";
import { readPreferences } from "@/lib/preferences";

export function loadPortal(user: PortalUser): PortalData {
  const access = portalAccess(user);
  const dashboard = readDashboard(catalogSubject(user));
  return {
    user,
    ...dashboard,
    oidc: publicOidc(dashboard.settings.passBrandName),
    access,
    preferences: readPreferences(user.sub, dashboard.groups),
    connectionOptions: access.isOwner ? { clients: listClientOptions(), groups: listDirectoryGroups() } : null,
  };
}
