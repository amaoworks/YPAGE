import { webUrl } from "@/lib/db/schema";
import { json, requireApiAuth } from "@/lib/http/api";
import { fetchPageMeta } from "@/lib/meta";

export const GET = requireApiAuth(async (request) => {
  const url = webUrl.parse(new URL(request.url).searchParams.get("url"));
  return json(await fetchPageMeta(url));
});
