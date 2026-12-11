import { maxBackupBytes } from "@/lib/backup";
import { backupSchema, importSchema } from "@/lib/db/schema";
import { importBackup } from "@/lib/db/store";
import { json, readJson, requirePortalAccess } from "@/lib/http/api";

export const POST = requirePortalAccess("canManageSite", async (request) => {
  const queryMode = new URL(request.url).searchParams.get("mode");
  if (queryMode !== null) {
    const mode = importSchema.shape.mode.parse(queryMode);
    const backup = backupSchema.parse(await readJson(request, maxBackupBytes));
    return json(importBackup(mode, backup));
  }

  const { mode, backup } = importSchema.parse(await readJson(request, maxBackupBytes + 1024));
  return json(importBackup(mode, backup));
});
