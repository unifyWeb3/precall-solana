// GET /api/v1/calls: every pick, preview only (never the pick). ?kind=real|practice to filter.
import { getMarket, listCalls } from "@/lib/server/chain";
import { preview } from "@/lib/server/preview";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");
  const now = Math.floor(Date.now() / 1000);
  try {
    const calls = await listCalls({ all: true });
    const out = await Promise.all(calls.map(async (c) => preview(c, await getMarket(c.group).catch(() => null), now, url.origin)));
    const data = out.filter((x) => !x.match.startsWith("REHEARSAL") && (kind === "real" || kind === "practice" ? x.kind === kind : true));
    return Response.json({ network: "solana-devnet", generated_at: new Date(now * 1000).toISOString(), calls: data }, { headers: { "cache-control": "s-maxage=15, stale-while-revalidate=30", "access-control-allow-origin": "*" } });
  } catch {
    return Response.json({ error: "could not read Solana devnet; retry shortly" }, { status: 503, headers: { "retry-after": "15" } });
  }
}
