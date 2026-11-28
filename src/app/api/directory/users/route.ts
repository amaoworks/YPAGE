import { accountInput, addAccount, listAccounts } from "@/lib/directory";
import { installation, isDirectoryOwner } from "@/lib/installation";
import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";

export const GET = requireApiAuth(async (_request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理账号");
  const users = await listAccounts(installation()!.owner);
  return json({ users });
});

export const POST = requireApiAuth(async (request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以添加账号");
  const input = accountInput.parse(await readJson(request));
  await addAccount(input, installation()!.issuer);
  return json({ username: input.username }, 201);
});
