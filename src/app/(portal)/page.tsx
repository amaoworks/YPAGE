import { cookies } from "next/headers";
import { HomeView, type ViewDensity } from "@/components/home-view";

export default async function HomePage() {
  const stored = (await cookies()).get("ypage-density")?.value;
  const initialDensity: ViewDensity = stored === "compact" ? "compact" : "comfort";
  return <HomeView initialDensity={initialDensity} />;
}
