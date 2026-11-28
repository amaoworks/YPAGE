import { deleteAccount, passwordResetInput, resetAccountPassword, usernameParam } from "@/lib/directory";
import { installation, isDirectoryOwner } from "@/lib/installation";
import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";

type Context = { params: Promise<{ username: string }> };

export const PATCH = requireApiAuth(async (request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以重置密码");
  const target = usernameParam.parse(decodeURIComponent((await params).username));
  const { password } = passwordResetInput.parse(await readJson(request));
  const username = await resetAccountPassword(target, password);
  return json({ username });
});

export const DELETE = requireApiAuth(async (_request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以删除账号");
  const target = usernameParam.parse(decodeURIComponent((await params).username));
  await deleteAccount(target, installation()!.owner);
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
