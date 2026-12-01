import { maxBackupBytes } from "@/lib/backup";
import { backupSchema, importSchema } from "@/lib/db/schema";
import { importBackup } from "@/lib/db/store";
import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";

export const POST = requireApiAuth(async (request) => {
  const queryMode = new URL(request.url).searchParams.get("mode");
  if (queryMode !== null) {
    const mode = importSchema.shape.mode.parse(queryMode);
    const backup = backupSchema.parse(await readJson(request, maxBackupBytes));
    return json(importBackup(mode, backup));
  }

  // Existing API clients wrap the backup in JSON. Allow space for the envelope.
  const { mode, backup } = importSchema.parse(await readJson(request, maxBackupBytes + 1024));
  if (Buffer.byteLength(JSON.stringify(backup)) > maxBackupBytes) {
    throw new ApiError(413, "payload_too_large", "备份超过 5 MiB");
  }
  return json(importBackup(mode, backup));
});
