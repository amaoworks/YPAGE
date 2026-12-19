import { maxBackupBytes } from "@/lib/backup";
import { backupSchema, importSchema } from "@/lib/db/schema";
import { importBackup, previewBackup } from "@/lib/db/store";
import { json, readJson, requirePortalAccess } from "@/lib/http/api";

export const POST = requirePortalAccess("canManageSite", async (request) => {
  const query = new URL(request.url).searchParams;
  const queryMode = query.get("mode");
  const { mode, backup } = queryMode === null
    ? importSchema.parse(await readJson(request, maxBackupBytes + 1024))
    : { mode: importSchema.shape.mode.parse(queryMode), backup: backupSchema.parse(await readJson(request, maxBackupBytes)) };
  if (query.get("preview") === "true") return json(previewBackup(mode, backup));
  return json(importBackup(mode, backup, {
    token: request.headers.get("X-Import-Preview") ?? undefined,
    allowWiderAccess: request.headers.get("X-Allow-Wider-Access") === "true",
  }));
});
