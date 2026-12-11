import { catalogRoleInput, setCatalogRole, usernameParam } from "@/lib/directory";
import { installation, isDirectoryOwner } from "@/lib/installation";
import { ApiError, readJson, requireApiAuth } from "@/lib/http/api";

type Context = { params: Promise<{ username: string }> };

export const PUT = requireApiAuth(async (request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以分配目录权限");
  const username = usernameParam.parse((await params).username);
  const { canEditCatalog } = catalogRoleInput.parse(await readJson(request));
  setCatalogRole(username, installation()!.owner, canEditCatalog);
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
