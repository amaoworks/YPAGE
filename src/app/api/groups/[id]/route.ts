import { z } from "zod";
import { editGroup, recordId } from "@/lib/db/schema";
import { deleteGroup, updateGroup } from "@/lib/db/store";
import { catalogSubject } from "@/lib/catalog-access";
import { json, readJson, requirePortalAccess } from "@/lib/http/api";

type Context = { params: Promise<{ id: string }> };
const emptyCondition = z.enum(["true", "false"]).nullable();

export const PATCH = requirePortalAccess("canEditCatalog", async (request, _user, { params }: Context) => {
  const id = recordId.parse((await params).id);
  return json(updateGroup(id, editGroup.parse(await readJson(request))));
});

export const DELETE = requirePortalAccess("canEditCatalog", async (request, user, { params }: Context) => {
  const condition = emptyCondition.parse(new URL(request.url).searchParams.get("onlyIfEmpty"));
  deleteGroup(recordId.parse((await params).id), condition === "true", catalogSubject(user));
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
});
