import type { Metadata } from "next";
import { AdminView } from "@/components/admin-view";
import { AccountForm } from "@/components/account-form";
import { getCurrentSession } from "@/lib/auth/session";
import { isDirectoryOwner } from "@/lib/installation";

export const metadata: Metadata = { title: "管理" };

export default async function AdminPage() {
  return <>
    {isDirectoryOwner(await getCurrentSession()) && <AccountForm />}
    <AdminView />
  </>;
}
