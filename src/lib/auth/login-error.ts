import { NextResponse } from "next/server";
import { safeNext } from "./oidc";

export function loginError(request: Request, status: number, code: string, message: string, next = "/") {
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
  if (!request.headers.get("accept")?.includes("text/html")) {
    return NextResponse.json({ error: { code, message } }, { status, headers });
  }
  const retry = "/api/auth/login?next=" + encodeURIComponent(safeNext(next));
  const text = message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return new NextResponse(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>登录未完成 · YPAGE</title>
<style>body{font:16px/1.6 system-ui;color:#163b3a;background:#f2f7f5}main{max-width:24rem;margin:16vh auto;padding:2rem;border-radius:1rem;background:white}a{display:inline-block;padding:.6rem 1rem;background:#12625b;color:white;border-radius:.5rem;text-decoration:none}</style>
<main>YPAGE<h1>登录未完成</h1><p>${text}</p><a href="${retry}">重新登录</a></main></html>`,
  { status, headers: { ...headers, "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" } });
}
