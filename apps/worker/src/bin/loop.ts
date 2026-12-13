// pnpm worker:loop — one tick every 60 s while this process holds the worker lease.
// A second instance cannot take the lease and idles (logging who holds it). Crashes inside a job
// or a tick are logged and the loop goes on. SIGINT/SIGTERM release the lease.
// Optional signed admin trigger (WORKER_ADMIN_PORT + ADMIN_WALLETS): POST /trigger on 127.0.0.1
// runs one tick now, without waiting for the interval. See runtime/adminTrigger.ts.
import "../runtime/env.ts";
import { PublicKey } from "@solana/web3.js";
import { conn } from "../../../../scripts/rpc.ts";
import { Lease } from "../runtime/lease.ts";
import { log, setLogTag } from "../runtime/log.ts";
import { runTick } from "../runtime/tick.ts";
import { startAdminTrigger, type AdminTrigger } from "../runtime/adminTrigger.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("worker is devnet-only until GO MAINNET");
const TICK_MS = Number(process.env.WORKER_TICK_MS ?? 60_000);
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const lease = new Lease("worker");
setLogTag(lease.holder);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

process.on("unhandledRejection", (e) => log("ERROR", `unhandled rejection: ${(e as Error)?.stack ?? e}`));
process.on("uncaughtException", (e) => log("ERROR", `uncaught exception: ${e.stack ?? e}`));
let stopping = false;
let admin: AdminTrigger | null = null;
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    log("INFO", `${sig}: releasing lease and exiting`);
    await admin?.close().catch(() => {});
    await lease.release();
    process.exit(0);
  });

let tick = 0;
let idle = false;
let tickRunning = false;
/** One tick under the lease. False when another holder has the lease (nothing ran).
 *  The in-process guard matters: lease.acquire() by the same holder just renews, so without
 *  it a periodic tick and an admin-triggered tick could run jobs concurrently. */
async function runOneTick(): Promise<boolean> {
  if (tickRunning) {
    log("WARN", "tick already running in this process; skipping");
    return false;
  }
  tickRunning = true;
  try {
    return await runTickGuarded();
  } finally {
    tickRunning = false;
  }
}

async function runTickGuarded(): Promise<boolean> {
  const busy = await lease.acquire();
  if (busy) {
    log("WARN", `idle: lease held by ${busy.holder} until ${busy.expiresAt}`);
    idle = true;
    return false;
  }
  if (idle) log("INFO", "lease acquired after idling");
  idle = false;
  tick++;
  const start = Date.now();
  // Renew every 30 s while the tick runs, so a long job never outlives the lease.
  const renew = setInterval(() => void lease.acquire().then((b) => b && log("CRITICAL", `lost lease to ${b.holder} mid-tick`)), 30_000);
  try {
    const jobs = await runTick({ connection: conn(), lease, tick, mint: MINT });
    const failed = Object.entries(jobs).filter(([, v]) => v.startsWith("error")).map(([k]) => k);
    log("INFO", `tick ${tick} done in ${Date.now() - start} ms${failed.length ? `, failed jobs: ${failed.join(", ")}` : ""}`);
  } finally {
    clearInterval(renew);
  }
  return true;
}

log("INFO", `worker loop start: tick every ${TICK_MS / 1000}s, lease ${lease.name} ttl ${lease.ttlMs / 1000}s`);
const adminPort = Number(process.env.WORKER_ADMIN_PORT ?? 0);
if (adminPort > 0) {
  admin = await startAdminTrigger({
    port: adminPort,
    host: process.env.WORKER_ADMIN_HOST || undefined,
    adminWallets: (process.env.ADMIN_WALLETS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    secret: process.env.WORKER_TRIGGER_SECRET || undefined,
    runTickNow: () => runOneTick(),
    log,
  }).catch((e) => {
    log("ERROR", `admin trigger failed to start (loop continues): ${(e as Error).message}`);
    return null;
  });
}
while (!stopping) {
  const start = Date.now();
  try {
    await runOneTick();
  } catch (e) {
    log("ERROR", `tick ${tick} crashed: ${(e as Error).stack ?? e}`);
  }
  await sleep(Math.max(1_000, TICK_MS - (Date.now() - start)));
}
