// Check the practice result rule on live devnet: firstBlockAtOrAfter(ts) returns a block at/after ts
// whose predecessor is before ts. Usage: npx tsx --env-file=.env scripts/debug/practice-block.ts [minutesAgo]
import { Connection } from "@solana/web3.js";
import { firstBlockAtOrAfter, resultLeg } from "../../apps/worker/src/practice/rounds.ts";
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const ts = Math.floor(Date.now() / 1000) - Number(process.argv[2] ?? 30) * 60;
const t0 = Date.now();
const b = await firstBlockAtOrAfter(conn, ts);
let prev = b.slot - 1;
let prevTime: number | null = null;
for (; prev > b.slot - 40 && prevTime === null; prev--) prevTime = await conn.getBlockTime(prev).catch(() => null);
console.log(`target ${new Date(ts * 1000).toISOString()} -> block ${b.slot} at ${new Date(b.time * 1000).toISOString()}, previous block ${prev + 1} at ${prevTime ? new Date(prevTime * 1000).toISOString() : "?"}; hash ${b.hash} -> leg ${resultLeg(b.hash)} (${Date.now() - t0} ms)`);
console.log(b.time >= ts && prevTime !== null && prevTime < ts ? "OK" : "WRONG");
