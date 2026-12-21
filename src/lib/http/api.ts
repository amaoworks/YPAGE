import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { portalAccess } from "@/lib/catalog-access";
import { isDirectoryOwner } from "@/lib/installation";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const noStore = "private, no-store";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": noStore } });
}

export function unauthorized(): Response {
  return json({ error: { code: "unauthorized", message: "请先登录" } }, 401);
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host && URL.parse(origin)?.host !== host) {
    throw new ApiError(403, "forbidden", "不允许的请求来源");
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    throw new ApiError(403, "forbidden", "不允许跨站请求");
  }
}

export function api<Args extends unknown[]>(
  handler: (request: Request, ...args: Args) => Response | Promise<Response>,
) {
  return async (request: Request, ...args: Args): Promise<Response> => {
    try {
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) assertSameOrigin(request);
      return await handler(request, ...args);
    } catch (error) {
      if (error instanceof ApiError) {
        return json(
          { error: { code: error.code, message: error.message, details: error.details } },
          error.status,
        );
      }
      if (error instanceof z.ZodError) {
        const details = error.issues.map(({ path, message }) => ({ path, message }));
        return json({ error: { code: "invalid_input", message: "请求参数格式不正确", details } }, 400);
      }
      console.error("YPAGE API request failed", error);
      return json({ error: { code: "internal_error", message: "服务器内部错误" } }, 500);
    }
  };
}

type User = NonNullable<Awaited<ReturnType<typeof getCurrentSession>>>;

export function requireApiAuth<Args extends unknown[]>(
  handler: (request: Request, user: User, ...args: Args) => Response | Promise<Response>,
) {
  return api(async (request: Request, ...args: Args) => {
    const user = await getCurrentSession();
    if (!user) return unauthorized();
    return handler(request, user, ...args);
  });
}

export function requirePortalAccess<Args extends unknown[]>(
  permission: "canEditCatalog" | "canManageSite",
  handler: (request: Request, user: User, ...args: Args) => Response | Promise<Response>,
) {
  return requireApiAuth((request, user, ...args: Args) => {
    if (!portalAccess(user)[permission]) throw new ApiError(403, "forbidden", "当前账号没有此操作的权限");
    return handler(request, user, ...args);
  });
}

export function assertAppConnectionOwner(
  user: User,
  input: { oidcClientId?: string | null; ssoLoginUrl?: string | null; allowedGroupIds?: string[] | null; newOidcClient?: unknown },
) {
  const changesConnection = input.oidcClientId !== undefined || input.ssoLoginUrl !== undefined ||
    input.allowedGroupIds !== undefined || input.newOidcClient !== undefined;
  if (changesConnection && !isDirectoryOwner(user)) {
    throw new ApiError(403, "forbidden", "只有初始化管理员可以配置单点登录和应用访问范围");
  }
}

export function createRequest(request: Request, subject: string) {
  const key = request.headers.get("Idempotency-Key");
  return key === null ? undefined : { key: z.uuid().parse(key), subject };
}

export function deleteGeneration(request: Request) {
  const value = new URL(request.url).searchParams.get("generation");
  return value === null ? undefined : z.coerce.number().int().nonnegative().parse(value);
}

export async function readJson(request: Request, limit = 64 * 1024): Promise<unknown> {
  const mediaType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw new ApiError(415, "unsupported_media_type", "请求体需要为 application/json");
  }
  if (Number(request.headers.get("content-length")) > limit) {
    throw new ApiError(413, "payload_too_large", "请求内容超过大小限制");
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw) > limit) {
    throw new ApiError(413, "payload_too_large", "请求内容超过大小限制");
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ApiError(400, "invalid_json", "请求体不是有效的 JSON");
  }
}
