import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminView, type AdminTab } from "@/components/admin/admin-view";
import { getCurrentSession } from "@/lib/auth/session";
import { portalAccess } from "@/lib/catalog-access";

export const metadata: Metadata = { title: "管理" };

function parseTab(value: string | string[] | undefined): AdminTab {
  if (value === "settings" || value === "users" || value === "backup") return value;
  return "catalog";
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [session, params] = await Promise.all([getCurrentSession(), searchParams]);
  const access = portalAccess(session);
  if (!access.canEditCatalog) redirect("/");
  const tab = parseTab(params.tab);
  return <AdminView initialTab={tab} />;
}
