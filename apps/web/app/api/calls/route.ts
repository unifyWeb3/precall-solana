// Public call list (no picks before reveal: only what is on chain for everyone).
import { listCalls } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export async function GET() {
  const calls = await listCalls();
  return Response.json({ calls, at: Math.floor(Date.now() / 1000) }, { headers: { "cache-control": "s-maxage=15, stale-while-revalidate=30" } });
}
