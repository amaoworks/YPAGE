import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { appOrigin, devAuthBypass } from "@/lib/config";
import { finishOidc, safeNext } from "@/lib/auth/oidc";
import {
  authCookieOptions, issueAuthToken, makeSessionUser, sessionCookie, sessionMaxAge, verifyAuthToken,
} from "@/lib/auth/session";
import { loginError } from "@/lib/auth/login-error";
import { api } from "@/lib/http/api";

const flowSchema = z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), next: z.string() });

function clearFlowError(request: Request, cookieName: string, status: number, code: string, message: string, next?: string) {
  const response = loginError(request, status, code, message, next);
  response.cookies.set(cookieName, "", { ...authCookieOptions(), maxAge: 0 });
  return response;
}

export const GET = api(async (request) => {
  if (devAuthBypass) return new NextResponse(null, { status: 302, headers: { Location: "/" } });

  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  if (!state || !/^[A-Za-z0-9_-]{32,128}$/.test(state)) {
    return loginError(request, 400, "invalid_oidc_state", "登录状态无效，请重新登录");
  }

  const jar = await cookies();
  const name = `ypage_oidc_${state}`;
  const pending = jar.get(name)?.value;
  if (!pending) return loginError(request, 400, "invalid_oidc_state", "登录请求已过期，请重新登录");

  const flow = flowSchema.safeParse(await verifyAuthToken("oidc-flow", pending));
  if (!flow.success || flow.data.state !== state) {
    return clearFlowError(request, name, 400, "invalid_oidc_state", "登录状态无效，请重新登录");
  }
  if (url.searchParams.has("error") || !url.searchParams.get("code")) {
    return clearFlowError(request, name, 400, "oidc_login_failed", url.searchParams.get("error") === "access_denied" ? "登录已取消或未获授权。" : "认证服务未完成授权。", flow.data.next);
  }

  try {
    const claims = await finishOidc(url.search, flow.data);
    const session = await issueAuthToken("session", makeSessionUser(claims), sessionMaxAge);
    const response = NextResponse.redirect(new URL(safeNext(flow.data.next), appOrigin()), 302);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.cookies.set(name, "", { ...authCookieOptions(), maxAge: 0 });
    response.cookies.set(sessionCookie, session, { ...authCookieOptions(), maxAge: sessionMaxAge });
    return response;
  } catch (error) {
    console.error("YPAGE OIDC callback failed", { name: error instanceof Error ? error.name : "unknown" });
    return clearFlowError(request, name, 400, "oidc_login_failed", "无法验证登录结果，请重新登录。", flow.data.next);
  }
});
