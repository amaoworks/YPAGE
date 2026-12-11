import { webUrl } from "@/lib/db/schema";
import { json, requirePortalAccess } from "@/lib/http/api";
import { fetchPageMeta } from "@/lib/meta";

export const GET = requirePortalAccess("canEditCatalog", async (request) => {
  const url = webUrl.parse(new URL(request.url).searchParams.get("url"));
  return json(await fetchPageMeta(url));
});
