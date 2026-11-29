import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";
import { isDirectoryOwner } from "@/lib/installation";
import { clientInput, listClients, registerClient } from "@/lib/oidc/clients";

export const GET = requireApiAuth((_request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  return json({ clients: listClients() });
});

export const POST = requireApiAuth(async (request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  return json({ client: registerClient(clientInput.parse(await readJson(request))) }, 201);
});
