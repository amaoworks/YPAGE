import { exportBackup } from "@/lib/db/store";
import { json, requirePortalAccess } from "@/lib/http/api";

export const GET = requirePortalAccess("canManageSite", () => {
  const backup = exportBackup();
  const response = json(backup);
  response.headers.set("Content-Disposition", `attachment; filename="ypage-backup-${backup.exportedAt.slice(0, 10)}.json"`);
  return response;
});
