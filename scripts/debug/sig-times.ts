// Block time and status of signatures: npx tsx --env-file=../../.env ../../scripts/debug/sig-times.ts <sig>...
import { Connection } from "@solana/web3.js";
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const sigs = process.argv.slice(2);
const st = await conn.getSignatureStatuses(sigs, { searchTransactionHistory: true });
for (const [i, s] of sigs.entries()) {
  const tx = await conn.getTransaction(s, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  console.log(s.slice(0, 8), tx?.blockTime ? new Date(tx.blockTime * 1000).toISOString().slice(0, 19) + "Z" : "no tx", st.value[i]?.err ? "ERR" : "ok");
}
