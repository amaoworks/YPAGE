import { accountGroupsInput, setAccountGroups, usernameParam } from "@/lib/directory";
import { isDirectoryOwner } from "@/lib/installation";
import { ApiError, readJson, requireApiAuth } from "@/lib/http/api";

type Context = { params: Promise<{ username: string }> };

export const PUT = requireApiAuth(async (request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以分配用户组");
  const username = usernameParam.parse((await params).username);
  const { groupIds } = accountGroupsInput.parse(await readJson(request));
  setAccountGroups(username, groupIds);
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
