import { recordId } from "@/lib/db/schema";
import { deleteDirectoryGroup, groupInput, renameDirectoryGroup } from "@/lib/directory";
import { isDirectoryOwner } from "@/lib/installation";
import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";

type Context = { params: Promise<{ id: string }> };

export const PATCH = requireApiAuth(async (request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理用户组");
  const id = recordId.parse((await params).id);
  const { name } = groupInput.parse(await readJson(request));
  return json({ group: renameDirectoryGroup(id, name) });
});

export const DELETE = requireApiAuth(async (_request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理用户组");
  deleteDirectoryGroup(recordId.parse((await params).id));
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
