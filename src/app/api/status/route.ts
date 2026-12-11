import { json, requireApiAuth } from "@/lib/http/api";
import { catalogSubject } from "@/lib/catalog-access";
import { readStatus } from "@/lib/status";

export const GET = requireApiAuth(async (request, user) =>
  json(await readStatus(new URL(request.url).searchParams.get("force") === "true", catalogSubject(user))),
);
