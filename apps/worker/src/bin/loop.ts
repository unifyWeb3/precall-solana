// pnpm worker:loop — one tick every 60 s while this process holds the worker lease.
// A second instance cannot take the lease and idles (logging who holds it). Crashes inside a job
// or a tick are logged and the loop goes on. SIGINT/SIGTERM release the lease.
import "../runtime/env.ts";
import { PublicKey } from "@solana/web3.js";
import { conn } from "../../../../scripts/rpc.ts";
import { Lease } from "../runtime/lease.ts";
import { log, setLogTag } from "../runtime/log.ts";
import { runTick } from "../runtime/tick.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("worker is devnet-only until GO MAINNET");
const TICK_MS = Number(process.env.WORKER_TICK_MS ?? 60_000);
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const lease = new Lease("worker");
setLogTag(lease.holder);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

process.on("unhandledRejection", (e) => log("ERROR", `unhandled rejection: ${(e as Error)?.stack ?? e}`));
process.on("uncaughtException", (e) => log("ERROR", `uncaught exception: ${e.stack ?? e}`));
let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    log("INFO", `${sig}: releasing lease and exiting`);
    await lease.release();
    process.exit(0);
  });

log("INFO", `worker loop start: tick every ${TICK_MS / 1000}s, lease ${lease.name} ttl ${lease.ttlMs / 1000}s`);
let tick = 0;
let idle = false;
while (!stopping) {
  const start = Date.now();
  try {
    const busy = await lease.acquire();
    if (busy) {
      log("WARN", `idle: lease held by ${busy.holder} until ${busy.expiresAt}`);
      idle = true;
    } else {
      if (idle) log("INFO", "lease acquired after idling");
      idle = false;
      tick++;
      // Renew every 30 s while the tick runs, so a long job never outlives the lease.
      const renew = setInterval(() => void lease.acquire().then((b) => b && log("CRITICAL", `lost lease to ${b.holder} mid-tick`)), 30_000);
      try {
        const jobs = await runTick({ connection: conn(), lease, tick, mint: MINT });
        const failed = Object.entries(jobs).filter(([, v]) => v.startsWith("error")).map(([k]) => k);
        log("INFO", `tick ${tick} done in ${Date.now() - start} ms${failed.length ? `, failed jobs: ${failed.join(", ")}` : ""}`);
      } finally {
        clearInterval(renew);
      }
    }
  } catch (e) {
    log("ERROR", `tick ${tick} crashed: ${(e as Error).stack ?? e}`);
  }
  await sleep(Math.max(1_000, TICK_MS - (Date.now() - start)));
}
