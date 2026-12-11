import { groupOrder } from "@/lib/db/schema";
import { reorderGroups } from "@/lib/db/store";
import { json, readJson, requirePortalAccess } from "@/lib/http/api";

export const PUT = requirePortalAccess("canEditCatalog", async (request) =>
  json(reorderGroups(groupOrder.parse(await readJson(request)).items)),
);
