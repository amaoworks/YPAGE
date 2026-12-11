import { json, requireApiAuth } from "@/lib/http/api";
import { loadPortal } from "@/lib/portal";

export const GET = requireApiAuth((_request, user) => json(loadPortal(user)));
