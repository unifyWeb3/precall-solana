// Public call list (no picks before reveal: only what is on chain for everyone).
// ?all=1 adds practice and rehearsal picks (used by My calls and the fresh-wallet check).
import { listCalls } from "@/lib/server/chain";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const all = new URL(req.url).searchParams.get("all") === "1";
  const calls = await listCalls({ all });
  return Response.json({ calls, at: Math.floor(Date.now() / 1000) }, { headers: { "cache-control": "s-maxage=15, stale-while-revalidate=30" } });
}
