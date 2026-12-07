// GET /api/verify?call=<address>: recompute a known call's commit-reveal from chain history
// (lib/verify.ts, ROUTE_LIMITS). The client chooses only the address; method, limits and page size are
// fixed here. Rules:
//   1. Only calls in our call index (listCalls: open calls + permanent CallRecords). Anything else is a
//      404 with no RPC read for it. The index is refreshed at most once per 60 s per server instance,
//      on a timer, never because an unknown address was asked for (a cold instance builds it once).
//   2. Per verification: 1 getSignaturesForAddress (<= 25 signatures) + getTransaction on the expected
//      publish and reveal txs; hard stop at 30 RPC calls.
//   3. Results cached per call: settled or closed calls forever, open calls 60 s, failures 30 s.
//   4. Per-IP token bucket: 10 verifications per hour (cache hits are free).
//   6. Every verification logs its RPC call count.
// Caches and buckets live in this server instance's memory.
import { PublicKey } from "@solana/web3.js";
import { connection, listCalls, type CallView } from "@/lib/server/chain";
import { Buckets } from "@/lib/server/rpcGuard";
import { ROUTE_LIMITS, verifyCall, type Verification } from "@/lib/verify";

export const dynamic = "force-dynamic";
const INDEX_TTL_MS = 60_000;
const OPEN_TTL_MS = 60_000;
const FAIL_TTL_MS = 30_000;
// listCalls: call + CallRecord getProgramAccounts for each of 3 desks (6), plus one pm-AMM group read
// for each call that has no CallRecord (its label comes from the market name).
const indexRpc = (calls: CallView[]) => 6 + calls.filter((c) => c.publishedTs === null).length;

const buckets = new Buckets(10, 10 / 3600);
let index: { at: number; byCall: Map<string, CallView> } | null = null;
let indexLoading: Promise<void> | null = null;
const results = new Map<string, { until: number; status: number; body: unknown }>();

async function refreshIndex(): Promise<void> {
  indexLoading ??= listCalls({ all: true })
    .then((calls) => {
      index = { at: Date.now(), byCall: new Map(calls.map((c) => [c.call, c])) };
      console.log(`verify index refreshed: ${calls.length} calls, ${indexRpc(calls)} RPC calls`);
    })
    .finally(() => {
      indexLoading = null;
    });
  return indexLoading;
}

const reply = (body: unknown, status: number, maxAge: number) => Response.json(body, { status, headers: { "cache-control": maxAge > 0 ? `public, max-age=${maxAge}` : "no-store" } });

export async function GET(req: Request) {
  const call = new URL(req.url).searchParams.get("call") ?? "";
  try {
    new PublicKey(call);
  } catch {
    return reply({ error: "call must be a Solana address" }, 400, 0);
  }
  const hit = results.get(call);
  if (hit && hit.until > Date.now()) return reply(hit.body, hit.status, Math.max(0, Math.floor((hit.until - Date.now()) / 1000)));

  const ip = req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!buckets.take(ip, 1)) return Response.json({ error: "verification limit reached (10 per hour); try again later" }, { status: 429, headers: { "retry-after": "360", "cache-control": "no-store" } });

  if (!index || Date.now() - index.at > INDEX_TTL_MS) {
    try {
      await refreshIndex();
    } catch (e) {
      if (!index) return reply({ error: `could not read the call index: ${(e as Error).message.slice(0, 120)}` }, 502, 0);
    }
  }
  const known = index!.byCall.get(call);
  if (!known) return reply({ error: "not a Precall call" }, 404, 0);

  const settled = known.closed || known.result !== "none";
  try {
    const v: Verification = await verifyCall(connection(), call, { ...ROUTE_LIMITS, lockTs: known.lockTs, revealed: known.revealed || known.closed ? undefined : false });
    console.log(`verify call=${call} status=${v.status} rpc=${v.rpcCalls}`);
    const final = settled && (v.status === "match" || v.status === "mismatch");
    const ttl = final ? Number.POSITIVE_INFINITY : v.status === "rpc-limit" ? FAIL_TTL_MS : OPEN_TTL_MS;
    results.set(call, { until: Date.now() + ttl, status: 200, body: v });
    if (results.size > 2000) for (const k of [...results.keys()].slice(0, 500)) results.delete(k);
    return reply(v, 200, final ? 86400 : Math.floor(ttl / 1000));
  } catch (e) {
    const body = { error: `could not read chain history: ${(e as Error).message.slice(0, 120)}` };
    console.log(`verify call=${call} status=error`);
    results.set(call, { until: Date.now() + FAIL_TTL_MS, status: 502, body });
    return reply(body, 502, 0);
  }
}
