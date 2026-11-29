import type { Metadata } from "next";
import { OidcView } from "@/components/oidc-view";

export const metadata: Metadata = { title: "接入" };

export default async function OidcPage({
  searchParams,
}: {
  searchParams: Promise<{ app?: string | string[] }>;
}) {
  const params = await searchParams;
  const appId = typeof params.app === "string" ? params.app : undefined;
  return <OidcView initialAppId={appId} />;
}
