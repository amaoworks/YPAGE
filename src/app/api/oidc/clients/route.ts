import { ApiError, json, readJson, requireApiAuth } from "@/lib/http/api";
import { isDirectoryOwner } from "@/lib/installation";
import { recordId } from "@/lib/db/schema";
import { registerClientForApp } from "@/lib/db/store";
import { clientInput, listClients, registerClient, summarizeClient } from "@/lib/oidc/clients";

const registration = clientInput.extend({ appId: recordId.optional() });

export const GET = requireApiAuth((_request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  return json({ clients: listClients() });
});

export const POST = requireApiAuth(async (request, user) => {
  if (!isDirectoryOwner(user)) throw new ApiError(403, "forbidden", "只有初始化管理员可以管理客户端");
  const { appId, ...input } = registration.parse(await readJson(request));
  return json({ client: summarizeClient(appId ? registerClientForApp(appId, input) : registerClient(input)) }, 201);
});
