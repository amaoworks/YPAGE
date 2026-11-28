import type { Metadata } from "next";
import { AdminView, type AdminTab } from "@/components/admin/admin-view";
import { getCurrentSession } from "@/lib/auth/session";
import { isDirectoryOwner } from "@/lib/installation";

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
  const isOwner = isDirectoryOwner(session);
  const tab = parseTab(params.tab);
  return <AdminView isOwner={isOwner} initialTab={tab === "users" && !isOwner ? "catalog" : tab} />;
}
