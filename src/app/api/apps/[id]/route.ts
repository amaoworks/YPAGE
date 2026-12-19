import { editApp, recordId } from "@/lib/db/schema";
import { deleteApp, updateApp } from "@/lib/db/store";
import { catalogSubject } from "@/lib/catalog-access";
import { assertAppConnectionOwner, deleteGeneration, json, readJson, requirePortalAccess } from "@/lib/http/api";

type Context = { params: Promise<{ id: string }> };

export const PATCH = requirePortalAccess("canEditCatalog", async (request, user, { params }: Context) => {
  const id = recordId.parse((await params).id);
  const input = editApp.parse(await readJson(request));
  assertAppConnectionOwner(user, input);
  return json(updateApp(id, input, catalogSubject(user)));
});

export const DELETE = requirePortalAccess("canEditCatalog", async (request, user, { params }: Context) => {
  deleteApp(recordId.parse((await params).id), catalogSubject(user), deleteGeneration(request));
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
