import { newGroup } from "@/lib/db/schema";
import { createGroup, listGroups } from "@/lib/db/store";
import { createRequest, json, readJson, requireApiAuth, requirePortalAccess } from "@/lib/http/api";

export const GET = requireApiAuth(() => json(listGroups()));

export const POST = requirePortalAccess("canEditCatalog", async (request, user) =>
  json(createGroup(newGroup.parse(await readJson(request)), createRequest(request, user.sub)), 201),
);
