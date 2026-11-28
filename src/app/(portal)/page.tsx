import { HomeView } from "@/components/home-view";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string | string[] }>;
}) {
  const params = await searchParams;
  const group = typeof params.group === "string" ? params.group : "all";
  return <HomeView initialGroup={group} />;
}
