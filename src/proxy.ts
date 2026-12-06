import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession, sessionCookie } from "@/lib/auth/session";
import { appOrigin } from "@/lib/config";
import { unauthorized } from "@/lib/http/api";
import { installation, managed } from "@/lib/installation";
import { interactionIconPath, interactionPath, isOidcEndpoint, oidcInternalOrigin } from "@/lib/oidc/paths";

const publicApi = new Set([
  "/api/health",
  "/api/auth/login",
  "/api/auth/callback",
  "/api/auth/logout",
]);

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (managed) {
    const setup = installation();
    if (setup?.ready && request.headers.get("host")?.toLowerCase() === new URL(setup.issuer).host) {
      if (isOidcEndpoint(pathname) || interactionIconPath.test(pathname) || (interactionPath.test(pathname) && request.method === "POST")) {
        return NextResponse.rewrite(new URL(pathname + search, oidcInternalOrigin));
      }
      if (interactionPath.test(pathname)) {
        return NextResponse.next();
      }
    }
    if (pathname === "/setup" || pathname === "/api/setup" || pathname === "/api/setup/status") {
      return NextResponse.next();
    }
    if (pathname !== "/api/health" && pathname !== "/favicon.ico" && !setup?.ready) {
      if (pathname.startsWith("/api/")) return unauthorized();
      // Next.js sends a relative Location for redirects within the request origin.
      return NextResponse.redirect(new URL("/setup", request.url), {
        status: 302,
        headers: { "Cache-Control": "no-store" },
      });
    }
  }
  if (publicApi.has(pathname) || pathname === "/favicon.ico") return NextResponse.next();
  const user = await getCurrentSession(request.cookies.get(sessionCookie)?.value ?? null);
  if (!user) {
    if (pathname === "/api" || pathname.startsWith("/api/")) return unauthorized();
    const params = new URLSearchParams({ next: pathname + search });
    const response = NextResponse.redirect(new URL(`/api/auth/login?${params}`, appOrigin()), 302);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|icon\\.svg|robots\\.txt).*)"],
};
