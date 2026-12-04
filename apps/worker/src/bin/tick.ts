// A single worker tick under the lease (manual run / debugging). The loop is bin/loop.ts.
import "../runtime/env.ts";
import { PublicKey } from "@solana/web3.js";
import { conn } from "../../../../scripts/rpc.ts";
import { Lease } from "../runtime/lease.ts";
import { log, setLogTag } from "../runtime/log.ts";
import { runTick } from "../runtime/tick.ts";

const lease = new Lease("worker");
setLogTag(`${lease.holder} manual`);
const busy = await lease.acquire();
if (busy) {
  log("WARN", `lease held by ${busy.holder} until ${busy.expiresAt}; not ticking`);
  process.exit(0);
}
try {
  await runTick({ connection: conn(), lease, tick: 0, mint: new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ") });
} finally {
  await lease.release();
}
process.exit(0);
