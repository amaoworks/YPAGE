import { createDirectoryGroup, groupInput } from "@/lib/directory";
import { isDirectoryOwner } from "@/lib/installation";
import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";

export const POST = requireApiAuth(async (request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理用户组");
  const { name } = groupInput.parse(await readJson(request));
  return json({ group: createDirectoryGroup(name) }, 201);
});
