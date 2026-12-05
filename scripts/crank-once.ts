// One manual pass of the settlement crank (same functions as the worker tick), under the worker
// lease so it never races the loop. Prints step results; every tx goes to OPS_LOG.
//   tsx scripts/crank-once.ts [unlock|resolve|settle|all]
import "../apps/worker/src/runtime/env.ts";
import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { demoUnlocks, resolveGroups, settleCalls, type CrankCtx } from "../apps/worker/src/crank/settle.ts";
import { loadRegistry } from "../apps/worker/src/results/registry.ts";
import { Lease } from "../apps/worker/src/runtime/lease.ts";
import { conn } from "./rpc.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const which = process.argv[2] ?? "all";
const lease = new Lease("worker");
const busy = await lease.acquire();
if (busy) {
  console.log(`worker lease held by ${busy.holder}; the loop does this. Not running.`);
  process.exit(2);
}
const ctx: CrankCtx = {
  connection: conn(),
  mint: new PublicKey(process.env.USDC_MINT!),
  now: Math.floor(Date.now() / 1000),
  beforeSend: () => lease.assertHeld(),
  tx: (what, sig) => {
    fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | crank: ${what} | settlement crank (manual pass) | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
    console.log(`${what}: ${sig}`);
  },
  critical: async (_k, msg) => console.log(`CRITICAL ${msg}`),
  info: (m) => console.log(m),
};
const groups = [...loadRegistry().values()];
if (which === "unlock" || which === "all") console.log("unlock", await demoUnlocks(ctx, groups));
if (which === "resolve" || which === "all") console.log("resolve", await resolveGroups(ctx, groups));
if (which === "settle" || which === "all") console.log("settle", await settleCalls(ctx, groups));
await lease.release();
process.exit(0);
