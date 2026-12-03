import { webUrl } from "@/lib/db/schema";

export async function probe(rawUrl: string, method: "GET" | "HEAD", signal: AbortSignal) {
  const target = webUrl.parse(rawUrl);
  const response = await fetch(target, {
    method,
    signal,
    redirect: "follow",
    headers: { "User-Agent": "YPAGE/0.1" },
  });
  return { response, url: new URL(response.url || target), status: response.status };
}

export async function readUpTo(response: Response, limit: number, truncate = false): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > limit) {
        if (!truncate) throw new Error("Probe response is too large");
        chunks.push(value.subarray(0, limit - size));
        break;
      }
      chunks.push(value);
      size += value.byteLength;
    }
    return Buffer.concat(chunks);
  } finally {
    void reader.cancel().catch(() => {});
  }
}
