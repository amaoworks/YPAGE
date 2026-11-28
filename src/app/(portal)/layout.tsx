import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { Shell } from "@/components/shell";
import type { ThemeMode } from "@/components/theme-toggle";
import { loadPortal } from "@/lib/portal";

export const dynamic = "force-dynamic";

function parseTheme(value: string | undefined): ThemeMode | null {
  return value === "light" || value === "dark" || value === "system" ? value : null;
}

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const [data, cookieStore] = await Promise.all([loadPortal(), cookies()]);
  const initialTheme = parseTheme(cookieStore.get("ypage-theme")?.value);
  return (
    <Shell initial={data} initialTheme={initialTheme}>
      {children}
    </Shell>
  );
}
