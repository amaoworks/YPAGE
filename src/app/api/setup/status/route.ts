import { installation } from "@/lib/installation";
import { json } from "@/lib/http/api";

export async function GET() {
  return json({ ready: Boolean(installation()?.ready) });
}
