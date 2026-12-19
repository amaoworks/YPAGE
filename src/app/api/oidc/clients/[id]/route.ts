import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";
import { isDirectoryOwner } from "@/lib/installation";
import { clientIdParam, clientInput, deleteClient, editClient, summarizeClient } from "@/lib/oidc/clients";

type Context = { params: Promise<{ id: string }> };

export const PUT = requireApiAuth(async (request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  const id = clientIdParam.parse((await params).id);
  return json({ client: summarizeClient(editClient(id, clientInput.parse(await readJson(request)))) });
});

export const DELETE = requireApiAuth(async (_request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  deleteClient(clientIdParam.parse((await params).id));
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
