import { appOrder } from "@/lib/db/schema";
import { reorderApps } from "@/lib/db/store";
import { catalogSubject } from "@/lib/catalog-access";
import { json, readJson, requirePortalAccess } from "@/lib/http/api";

export const PUT = requirePortalAccess("canEditCatalog", async (request, user) =>
  json(reorderApps(appOrder.parse(await readJson(request)).items, catalogSubject(user))),
);
