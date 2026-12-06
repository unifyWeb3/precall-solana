// Raw pm-AMM leg state (lZero, reserves, endTs) for a group: npx tsx --env-file=../../.env ../../scripts/debug/leg-state.ts <group>
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { PM_AMM_PROGRAM_ID } from "../../packages/sdk/src/pmAmm.ts";
import { USDC_MINT } from "../../apps/web/lib/config.ts";
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const pm = PmAmmClient.readOnly(conn, PM_AMM_PROGRAM_ID, USDC_MINT);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const g: any = await pm.accounts.groupMarket.fetch(new PublicKey(process.argv[2]!));
for (const leg of g.legs.slice(0, g.legCount)) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m: any = await pm.accounts.market.fetch(leg);
  console.log(leg.toBase58().slice(0, 8), Object.fromEntries(Object.entries(m).filter(([k]) => /lZero|reserve|endTs|totalLp|resolved|winning/i.test(k)).map(([k, v]) => [k, String(v)])));
}
