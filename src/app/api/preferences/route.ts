import { json, readJson, requireApiAuth } from "@/lib/http/api";
import { preferenceInput, updatePreferences } from "@/lib/preferences";

export const PATCH = requireApiAuth(async (request, user) =>
  json(updatePreferences(user, preferenceInput.parse(await readJson(request)))),
);
