// Browser -> /api/rpc -> devnet RPC. Keeps the RPC API key on the server. Rules (lib/server/rpcGuard.ts):
// method allowlist; transactions may only call our program, pm-AMM and Solana's standard programs;
// getProgramAccounts only on our program with filters; a per-IP token bucket; reads cached ~3 s.
import { rpcUrl } from "@/lib/server/chain";
import { Buckets, CACHE_MS, CACHEABLE, checkCall, costOf, type RpcCall } from "@/lib/server/rpcGuard";

const buckets = new Buckets();
const cache = new Map<string, { at: number; body: string }>();
const json = (body: unknown, status: number, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { "cache-control": "no-store", ...extra } });

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad json" }, 400);
  }
  const calls = (Array.isArray(body) ? body : [body]) as RpcCall[];
  if (calls.length === 0 || calls.length > 20) return json({ error: "batch must hold 1 to 20 calls" }, 400);
  for (const c of calls) {
    const v = checkCall(c);
    if (!v.ok) return json({ error: v.error }, v.status);
  }
  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!buckets.take(ip, calls.reduce((a, c) => a + costOf(String(c.method)), 0))) return json({ error: "rate limited; slow down" }, 429, { "retry-after": "2" });

  const single = !Array.isArray(body) && CACHEABLE.has(String(calls[0]!.method));
  const key = single ? JSON.stringify([calls[0]!.method, calls[0]!.params ?? []]) : "";
  const hit = single ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) {
    const id = (body as { id?: unknown }).id;
    return new Response(JSON.stringify({ ...(JSON.parse(hit.body) as object), id: id ?? null }), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store", "x-cache": "hit" } });
  }
  const r = await fetch(rpcUrl(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
  const text = await r.text();
  if (single && r.ok && !text.includes('"error"')) {
    cache.set(key, { at: Date.now(), body: text });
    if (cache.size > 500) for (const k of [...cache.keys()].slice(0, 100)) cache.delete(k);
  }
  return new Response(text, { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
