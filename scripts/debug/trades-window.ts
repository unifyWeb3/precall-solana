// Lists pm-AMM swaps on a group's legs between two times, by signer (house wallets marked).
// npx tsx --env-file=.env scripts/debug/trades-window.ts <group> <fromIso> <toIso>
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { PM_AMM_PROGRAM_ID } from "../../packages/sdk/src/pmAmm.ts";
import { HOUSE_WALLETS } from "../../apps/web/lib/config.ts";
const [group, from, to] = process.argv.slice(2) as [string, string, string];
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const pm = PmAmmClient.readOnly(conn, PM_AMM_PROGRAM_ID, new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"));
const gm = (await pm.accounts.groupMarket.fetch(new PublicKey(group))) as { legs: PublicKey[]; legCount: number };
const t0 = Date.parse(from) / 1000, t1 = Date.parse(to) / 1000;
for (const [i, leg] of gm.legs.slice(0, gm.legCount).entries()) {
  const sigs = (await conn.getSignaturesForAddress(leg, { limit: 200 })).filter((s) => !s.err && s.blockTime && s.blockTime >= t0 && s.blockTime <= t1);
  for (const s of sigs) {
    const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
    const logs = tx?.meta?.logMessages ?? [];
    const ix = logs.map((l) => /Instruction: (\w+)/.exec(l)?.[1]).filter(Boolean).join(",");
    const signer = tx?.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58() ?? "?";
    console.log(new Date(s.blockTime! * 1000).toISOString(), `leg ${i}`, ix, signer, HOUSE_WALLETS.has(signer) ? "(house)" : "EXTERNAL", s.signature);
  }
}
console.log("done");
process.exit(0);
