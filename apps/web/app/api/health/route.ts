// GET /api/health: is the system alive right now? Read from chain, cached 15 s per server instance.
//   worker    the worker's last on-chain heartbeat (sent every 10 min; stale after 15 min, as the site banner)
//   calls     open real and practice calls from our call index
//   vault     forfeited-stake vault balance (test USDC)
//   build     the git commit this deployment was built from (set by scripts/deploy-web.sh)
// ok is true only when every read worked and the heartbeat is fresh. Answers 200 either way, so a
// monitor reads ok rather than the status code; nothing here is secret.
import { PublicKey } from "@solana/web3.js";
import { connection, getHeartbeat, listCalls } from "@/lib/server/chain";
import { VAULT } from "@/lib/proof";
import { WORKER_STALE_SECS } from "@/components/WorkerBanner";
import { sellerPayTo, X402_AMOUNT, X402_ASSET, X402_NETWORK } from "@/app/api/v1/corpus/route";

export const dynamic = "force-dynamic";
let cached: { at: number; body: unknown } | null = null;

async function read() {
  const now = Math.floor(Date.now() / 1000);
  const [hb, calls, vault] = await Promise.all([
    getHeartbeat().catch(() => undefined),
    listCalls({ all: true }).catch(() => undefined),
    connection().getTokenAccountBalance(new PublicKey(VAULT), "confirmed").then((b) => b.value.uiAmountString ?? null).catch(() => undefined),
  ]);
  const ageSecs = hb ? now - hb.at : null;
  const open = calls?.filter((c) => !c.closed && c.result === "none");
  const practice = (c: { label: string }) => /^Practice\b/i.test(c.label);
  const fresh = ageSecs !== null && ageSecs <= WORKER_STALE_SECS;
  return {
    ok: fresh && calls !== undefined && vault !== undefined,
    at: new Date(now * 1000).toISOString(),
    cluster: "devnet",
    worker: hb === undefined ? { error: "heartbeat read failed" } : { fresh, lastHeartbeatAgeSecs: ageSecs, staleAfterSecs: WORKER_STALE_SECS, tick: hb?.tick ?? null, signature: hb?.signature ?? null },
    calls: open === undefined ? { error: "call index read failed" } : { openReal: open.filter((c) => !practice(c)).length, openPractice: open.filter(practice).length },
    vault: vault === undefined ? { error: "vault read failed" } : { address: VAULT, testUsdc: vault },
    x402: { configured: sellerPayTo() !== null, payTo: sellerPayTo(), facilitator: process.env.X402_FACILITATOR_URL ?? "https://x402.org/facilitator", network: X402_NETWORK, asset: X402_ASSET, amount: X402_AMOUNT },
    build: { commit: process.env.NEXT_PUBLIC_BUILD_COMMIT ?? null },
  };
}

export async function GET() {
  if (!cached || Date.now() - cached.at > 15_000) cached = { at: Date.now(), body: await read() };
  return Response.json(cached.body, { headers: { "cache-control": "public, max-age=15" } });
}
