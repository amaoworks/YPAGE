import { maxBackupBytes } from "@/lib/backup";
import { exportBackup } from "@/lib/db/store";
import { json, requirePortalAccess } from "@/lib/http/api";

export const GET = requirePortalAccess("canManageSite", () => {
  const backup = exportBackup();
  const body = JSON.stringify(backup);
  if (Buffer.byteLength(body) > maxBackupBytes) {
    return json({ error: { code: "backup_too_large", message: "快照超过 5 MiB，请按运维指南备份完整 SQLite 数据卷" } }, 413);
  }
  const response = new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
  response.headers.set("Content-Disposition", `attachment; filename="ypage-backup-${backup.exportedAt.slice(0, 10)}.json"`);
  return response;
});
