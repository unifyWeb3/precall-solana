// Browser -> /api/rpc -> devnet RPC. Keeps the RPC API key on the server; only read and send
// methods a wallet app needs are forwarded.
import { rpcUrl } from "@/lib/server/chain";

const ALLOWED = new Set([
  "getAccountInfo", "getMultipleAccounts", "getBalance", "getLatestBlockhash", "getTokenAccountBalance", "getTokenAccountsByOwner",
  "getSignatureStatuses", "getTransaction", "getSlot", "getBlockHeight", "getMinimumBalanceForRentExemption", "getFeeForMessage",
  "isBlockhashValid", "sendTransaction", "simulateTransaction", "getProgramAccounts", "getEpochInfo", "getRecentPrioritizationFees", "getGenesisHash", "getVersion",
]);

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 20) return Response.json({ error: "batch too large" }, { status: 400 });
  for (const c of calls as { method?: string }[]) if (!c || typeof c.method !== "string" || !ALLOWED.has(c.method)) return Response.json({ error: `method not allowed: ${String(c?.method)}` }, { status: 403 });
  const r = await fetch(rpcUrl(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
  return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
