// Calibrate: L0 per mUSDC deposited, and price impact of a 10 mUSDC buy at kickoff, from a live leg.
import "dotenv/config";
import { PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { estimateSwapOutput, i80f48ToNumber } from "@pm-amm/sdk/math";
import { conn } from "../rpc.ts";
const s = JSON.parse((await import("node:fs")).readFileSync("research/evidence/e2e-state.json", "utf8"));
const c = PmAmmClient.readOnly(conn(), new PublicKey(process.env.PM_AMM_PROGRAM_ID!), new PublicKey(process.env.USDC_MINT!));
const now = Math.floor(Date.now() / 1000);
for (const l of s.legs) {
  const m: any = await c.accounts.market.fetch(new PublicKey(l));
  const L0 = i80f48ToNumber(m.lZero), ry = i80f48ToNumber(m.reserveYes), rn = i80f48ToNumber(m.reserveNo);
  const T = Number(m.endTs.toString()) - now;
  console.log({ L0, ry, rn, secsLeft: T, lEff: L0 * Math.sqrt(T), sqrtT: Math.sqrt(T) });
}
process.exit(0);
