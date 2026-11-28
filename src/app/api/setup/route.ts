import { assertSetupAccess, initialize, setupInput } from "@/lib/directory";
import { api, json, readJson } from "@/lib/http/api";
import { configuredPublicUrl } from "@/lib/public-url";

export const POST = api(async (request) => {
  const body = await readJson(request);
  const site = configuredPublicUrl();
  const input = setupInput.parse(site && body && typeof body === "object" && !Array.isArray(body)
    ? { ...body, site, issuer: site }
    : body);
  assertSetupAccess(request, input.token);
  await initialize(input);
  return json({ site: input.site }, 201);
}, { setup: true });
