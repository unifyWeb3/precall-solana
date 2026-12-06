// Token balance changes of a tx's signer (or OWNER=<wallet>): npx tsx --env-file=.env scripts/debug/tx-deltas.ts <sig>...
import { Connection } from "@solana/web3.js";
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
for (const sig of process.argv.slice(2)) {
  const tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0 });
  const signer = process.env.OWNER ?? tx!.transaction.message.accountKeys.find((k) => k.signer)!.pubkey.toBase58();
  const pre = tx!.meta!.preTokenBalances ?? [], post = tx!.meta!.postTokenBalances ?? [];
  const mints = new Set([...pre, ...post].filter((b) => b.owner === signer).map((b) => b.mint));
  const d = [...mints].map((m) => `${m.slice(0, 6)} ${((Number(post.find((b) => b.owner === signer && b.mint === m)?.uiTokenAmount.amount ?? 0) - Number(pre.find((b) => b.owner === signer && b.mint === m)?.uiTokenAmount.amount ?? 0)) / 1e6).toFixed(2)}`);
  console.log(sig.slice(0, 10), d.join(" | "));
}
process.exit(0);
