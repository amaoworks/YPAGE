import { newGroup } from "@/lib/db/schema";
import { createGroup, listGroups } from "@/lib/db/store";
import { json, readJson, requireApiAuth, requirePortalAccess } from "@/lib/http/api";

export const GET = requireApiAuth(() => json(listGroups()));

export const POST = requirePortalAccess("canEditCatalog", async (request) =>
  json(createGroup(newGroup.parse(await readJson(request))), 201),
);
