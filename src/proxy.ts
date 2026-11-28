import { NextRequest, NextResponse } from "next/server";
import { getCurrentSession, sessionCookie } from "@/lib/auth/session";
import { appOrigin } from "@/lib/config";
import { unauthorized } from "@/lib/http/api";
import { installation, managed } from "@/lib/installation";

const publicApi = new Set([
  "/api/health",
  "/api/auth/login",
  "/api/auth/callback",
  "/api/auth/logout",
]);

// Tinyauth v5's browser routes, OIDC endpoints, and frontend assets.
const passPaths = new Set([
  "/authorize", "/oidc/authorize", "/login", "/logout", "/continue", "/totp",
  "/forgot-password", "/unauthorized", "/error",
  "/.well-known/openid-configuration", "/.well-known/jwks.json", "/.well-known/webfinger",
  "/background.webp", "/favicon.ico", "/favicon.svg", "/favicon-96x96.png",
  "/apple-touch-icon.png", "/site.webmanifest", "/web-app-manifest-192x192.png",
  "/web-app-manifest-512x512.png",
]);
const passPrefixes = ["/api/oidc/", "/api/user/", "/api/context/", "/api/oauth/", "/assets/", "/resources/"];

function buildCsp(): string {
  const scriptSrc =
    process.env.NODE_ENV === "production"
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function nextWithCsp(pathname: string): NextResponse {
  const response = NextResponse.next();
  if (pathname !== "/api/favicon") {
    response.headers.set("Content-Security-Policy", buildCsp());
  }
  return response;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (managed) {
    const setup = installation();
    if (
      setup?.ready &&
      request.headers.get("host")?.toLowerCase() === new URL(setup.issuer).host &&
      (setup.site !== setup.issuer || passPaths.has(pathname) || passPrefixes.some((prefix) => pathname.startsWith(prefix)))
    ) {
      const target = new URL("http://tinyauth:3000");
      target.pathname = pathname;
      target.search = search;
      return NextResponse.rewrite(target);
    }
    if (pathname === "/setup" || pathname === "/api/setup" || pathname === "/api/setup/status") {
      return nextWithCsp(pathname);
    }
    if (pathname !== "/api/health" && pathname !== "/favicon.ico" && !setup?.ready) {
      if (pathname.startsWith("/api/")) return unauthorized();
      const setupUrl = request.nextUrl.clone();
      setupUrl.host = request.headers.get("host") ?? setupUrl.host;
      setupUrl.pathname = "/setup";
      setupUrl.search = "";
      return NextResponse.redirect(setupUrl, { status: 302, headers: { "Cache-Control": "no-store" } });
    }
  }
  if (publicApi.has(pathname) || pathname === "/favicon.ico") return nextWithCsp(pathname);
  const user = await getCurrentSession(request.cookies.get(sessionCookie)?.value ?? null);
  if (!user) {
    if (pathname === "/api" || pathname.startsWith("/api/")) return unauthorized();
    const params = new URLSearchParams({ next: pathname + search });
    const response = NextResponse.redirect(new URL(`/api/auth/login?${params}`, appOrigin()), 302);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  return nextWithCsp(pathname);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|icon\\.svg|robots\\.txt).*)"],
};
