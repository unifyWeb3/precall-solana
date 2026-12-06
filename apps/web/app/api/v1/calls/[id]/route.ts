// GET /api/v1/calls/:id: one pick, preview only (never the pick).
import { getCall, getMarket } from "@/lib/server/chain";
import { preview } from "@/lib/server/preview";

export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const now = Math.floor(Date.now() / 1000);
  try {
    const c = await getCall(id);
    if (!c) return Response.json({ error: "no pick with this id" }, { status: 404 });
    const m = await getMarket(c.group).catch(() => null);
    return Response.json({ network: "solana-devnet", generated_at: new Date(now * 1000).toISOString(), call: preview(c, m, now, new URL(req.url).origin) }, { headers: { "cache-control": "s-maxage=15, stale-while-revalidate=30", "access-control-allow-origin": "*" } });
  } catch {
    return Response.json({ error: "could not read Solana devnet; retry shortly" }, { status: 503, headers: { "retry-after": "15" } });
  }
}
