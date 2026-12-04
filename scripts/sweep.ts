// One-off faucet sweep (the worker loop also runs it hourly): see apps/worker/src/jobs/sweep.ts.
import "dotenv/config";
import { PublicKey } from "@solana/web3.js";
import { sweep } from "../apps/worker/src/jobs/sweep.ts";
import { Lease } from "../apps/worker/src/runtime/lease.ts";
import { conn } from "./rpc.ts";

const lease = new Lease("worker");
const busy = await lease.acquire();
if (busy) throw new Error(`worker lease held by ${busy.holder} until ${busy.expiresAt}; the loop sweeps hourly`);
try {
  console.log(JSON.stringify(await sweep({ connection: conn(), mint: new PublicKey(process.env.USDC_MINT!), faucetUrl: process.env.PM_AMM_FAUCET_URL!, beforeSend: () => lease.assertHeld() })));
} finally {
  await lease.release();
}
process.exit(0);
