// Runs the /api/verify limits (lib/verify.ts ROUTE_LIMITS) against every call the public API lists and
// prints the RPC calls each verification needed, so the worst case is measured, not assumed.
// Usage: npx tsx --env-file=.env scripts/debug/verify-worst-case.ts [site]
import { Connection } from "@solana/web3.js";
import { ROUTE_LIMITS, verifyCall } from "../../apps/web/lib/verify.ts";

const site = process.argv[2] ?? "https://precall-solana.vercel.app";
const conn = new Connection(process.env.RPC_URLS?.split(",")[0] ?? "https://api.devnet.solana.com", "confirmed");
const list = (await (await fetch(`${site}/api/v1/calls`)).json()) as { calls: { id: string; match: string; kickoff: string; status: string }[] };
const rows: [string, string, number, string][] = [];
for (const c of list.calls) {
  const v = await verifyCall(conn, c.id, { ...ROUTE_LIMITS, lockTs: Date.parse(c.kickoff) / 1000 });
  rows.push([c.id.slice(0, 8), c.match.slice(0, 28), v.rpcCalls, v.status]);
}
rows.sort((a, b) => b[2] - a[2]);
for (const r of rows) console.log(r.join("  "));
console.log(`calls: ${rows.length}; RPC calls per verification: worst ${rows[0]?.[2]}, median ${rows[Math.floor(rows.length / 2)]?.[2]}; hard cap ${ROUTE_LIMITS.maxRpc}`);
process.exit(0);
