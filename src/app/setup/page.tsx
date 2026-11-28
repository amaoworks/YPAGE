import { notFound, redirect } from "next/navigation";
import { AccountForm } from "@/components/account-form";
import { installation, managed } from "@/lib/installation";
import { configuredPublicUrl } from "@/lib/public-url";

export const dynamic = "force-dynamic";

export default function SetupPage() {
  if (!managed) notFound();
  const saved = installation();
  if (saved?.ready) redirect(saved.site);
  const site = configuredPublicUrl();
  return <main className="setup-page">
    <AccountForm setup={{ site: site ?? saved?.site, issuer: saved?.issuer, owner: saved?.owner,
      fixedSite: Boolean(site), token: Boolean(process.env.YPAGE_SETUP_TOKEN) }} />
  </main>;
}
