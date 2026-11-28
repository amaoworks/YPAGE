import { installation } from "@/lib/installation";
import { json } from "@/lib/http/api";

export async function GET() {
  if (!installation()?.ready) return json({ ready: false });
  try {
    const response = await fetch("http://tinyauth:3000/api/healthz", { cache: "no-store", signal: AbortSignal.timeout(1500) });
    return json({ ready: response.ok });
  } catch {
    return json({ ready: false });
  }
}
