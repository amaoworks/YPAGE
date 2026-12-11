import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import type { ThemeMode } from "@/components/theme-toggle";
import { loadPortal } from "@/lib/portal";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

function parseTheme(value: string | undefined): ThemeMode | null {
  return value === "light" || value === "dark" || value === "system" ? value : null;
}

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const [user, cookieStore] = await Promise.all([getCurrentSession(), cookies()]);
  if (!user) redirect("/api/auth/login?next=/");
  const data = loadPortal(user);
  const initialTheme = parseTheme(cookieStore.get("ypage-theme")?.value);
  return (
    <Shell key={user.sub} initial={data} initialTheme={initialTheme}>
      {children}
    </Shell>
  );
}
