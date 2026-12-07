// GET /api/verify?call=<address>: recompute a call's commit-reveal from chain history (lib/verify.ts).
// Works for closed calls too. A revealed result never changes, so matches are cached in memory.
import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/server/chain";
import { verifyCall, type Verification } from "@/lib/verify";

const done = new Map<string, Verification>();

export async function GET(req: Request) {
  const call = new URL(req.url).searchParams.get("call") ?? "";
  try {
    new PublicKey(call);
  } catch {
    return Response.json({ error: "call must be a Solana address" }, { status: 400 });
  }
  const hit = done.get(call);
  if (hit) return Response.json(hit, { headers: { "cache-control": "public, max-age=3600" } });
  try {
    const v = await verifyCall(connection(), call);
    if (v.status === "match" || v.status === "mismatch") done.set(call, v);
    return Response.json(v, { headers: { "cache-control": v.status === "match" || v.status === "mismatch" ? "public, max-age=3600" : "no-store" } });
  } catch (e) {
    return Response.json({ error: `could not read chain history: ${(e as Error).message.slice(0, 120)}` }, { status: 502 });
  }
}
