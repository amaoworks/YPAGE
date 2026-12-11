import { editSettings } from "@/lib/db/schema";
import { getSettings, updateSettings } from "@/lib/db/store";
import { json, readJson, requireApiAuth, requirePortalAccess } from "@/lib/http/api";

export const GET = requireApiAuth(() => json(getSettings()));

export const PATCH = requirePortalAccess("canManageSite", async (request) =>
  json(updateSettings(editSettings.parse(await readJson(request)))),
);
