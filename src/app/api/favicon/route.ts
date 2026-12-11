import { portalAccess } from "@/lib/catalog-access";
import { webUrl } from "@/lib/db/schema";
import { hasVisibleAppUrl } from "@/lib/db/store";
import { getFavicon } from "@/lib/favicon";
import { ApiError, requireApiAuth } from "@/lib/http/api";

export const GET = requireApiAuth(async (request, user) => {
  const url = webUrl.parse(new URL(request.url).searchParams.get("url"));
  if (!portalAccess(user).canEditCatalog && !hasVisibleAppUrl(url, user.sub)) {
    throw new ApiError(404, "not_found", "项目图标不存在");
  }
  const { body, type } = await getFavicon(url);
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, max-age=3600",
      "Vary": "Cookie",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
