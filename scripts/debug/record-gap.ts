// One-off: record a gap that happened before the gap logger existed. tsx scripts/debug/record-gap.ts <fromISO> <toISO>
import "dotenv/config";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { delayedInGap, recordGap } from "../../apps/worker/src/runtime/report.ts";
import { loadRegistry } from "../../apps/worker/src/results/registry.ts";
import { conn } from "../rpc.ts";
const [a, b] = process.argv.slice(2);
const from = Math.floor(Date.parse(a!) / 1000);
const to = Math.floor(Date.parse(b!) / 1000);
const d = await delayedInGap(conn(), new PublicKey(process.env.USDC_MINT!), [...loadRegistry().values()], from, to);
recordGap(path.resolve(import.meta.dirname, "../../research/STATUS.md"), from, to, d);
console.log(d);
process.exit(0);
