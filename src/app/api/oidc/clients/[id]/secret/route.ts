import { ApiError, json, requireApiAuth } from "@/lib/http/api";
import { isDirectoryOwner } from "@/lib/installation";
import { clientIdParam, rotateClientSecret } from "@/lib/oidc/clients";

type Context = { params: Promise<{ id: string }> };

export const POST = requireApiAuth(async (_request, user, { params }: Context) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  return json({ client: rotateClientSecret(clientIdParam.parse((await params).id)) });
});
