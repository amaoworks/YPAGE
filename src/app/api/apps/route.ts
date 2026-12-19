import { newApp, recordId } from "@/lib/db/schema";
import { createApp, listApps } from "@/lib/db/store";
import { catalogSubject } from "@/lib/catalog-access";
import { assertAppConnectionOwner, createRequest, json, readJson, requireApiAuth, requirePortalAccess } from "@/lib/http/api";

export const GET = requireApiAuth((request, user) => {
  const groupId = new URL(request.url).searchParams.get("groupId");
  return json(listApps(groupId === null ? undefined : recordId.parse(groupId), catalogSubject(user)));
});

export const POST = requirePortalAccess("canEditCatalog", async (request, user) => {
  const input = newApp.parse(await readJson(request));
  assertAppConnectionOwner(user, input);
  return json(createApp(input, createRequest(request, user.sub), catalogSubject(user)), 201);
});
