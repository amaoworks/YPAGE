import { ApiError, json, requireApiAuth } from "@/lib/http/api";
import { isDirectoryOwner } from "@/lib/installation";
import { clientIdParam, readClientSecret, rotateClientSecret, summarizeClient } from "@/lib/oidc/clients";

type Context = { params: Promise<{ id: string }> };

export const GET = requireApiAuth(async (_request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以查看密钥");
  return json({ clientSecret: readClientSecret(clientIdParam.parse((await params).id)) });
});

export const POST = requireApiAuth(async (_request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  return json({ client: summarizeClient(rotateClientSecret(clientIdParam.parse((await params).id))) });
});
