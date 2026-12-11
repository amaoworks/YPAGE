import type { Metadata } from "next";
import { OidcView } from "@/components/oidc-view";
import { getCurrentSession } from "@/lib/auth/session";
import { isDirectoryOwner } from "@/lib/installation";
import { listClients } from "@/lib/oidc/clients";

export const metadata: Metadata = { title: "接入" };

export default async function OidcPage({ searchParams }: {
  searchParams: Promise<{ app?: string | string[] }>;
}) {
  const [params, session] = await Promise.all([searchParams, getCurrentSession()]);
  const clients = isDirectoryOwner(session) ? listClients() : null;
  const appId = typeof params.app === "string" ? params.app : undefined;
  return <OidcView key={appId ?? "clients"} clients={clients} initialAppId={appId} />;
}
