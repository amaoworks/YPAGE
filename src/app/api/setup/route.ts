import { assertSetupAccess, initialize, setupInput } from "@/lib/directory";
import { api, json, readJson } from "@/lib/http/api";
import { configuredPublicUrl } from "@/lib/public-url";

export const POST = api(async (request) => {
  assertSetupAccess();
  const body = await readJson(request);
  const site = configuredPublicUrl();
  const input = setupInput.parse(site && body && typeof body === "object" && !Array.isArray(body)
    ? { ...body, site, issuer: site }
    : body);
  await initialize(input);
  return json({ site: input.site }, 201);
});
