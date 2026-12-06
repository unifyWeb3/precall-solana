// Independent on-chain check of the rehearsal outcome: accounts closed, token deltas of each claim.
import "dotenv/config";
import { PublicKey } from "@solana/web3.js";
import { conn } from "../rpc.ts";
import { backupPda, viewPda, recordPda } from "../../packages/sdk/src/pda.ts";
const c = conn();
const mint = process.env.USDC_MINT!;
const calls = { "Bayern (Win)": "25c6YzpRvikL1pWcm1n2SNDWnp7wVq9XFFjC3rVqut2g", "Leipzig (Loss)": "9w94stBcXfeehG9xZsJxxxEe5y5XDAGC8WHL3Sqs33t7" };
for (const [k, a] of Object.entries(calls)) {
  const call = new PublicKey(a);
  const [ci, bi, vi] = await Promise.all([c.getAccountInfo(call), c.getAccountInfo(backupPda(call)), c.getAccountInfo(viewPda(call))]);
  console.log(k, "call:", ci ? "OPEN" : "closed", "backup:", bi ? "OPEN" : "closed", "view:", vi ? "OPEN" : "closed", "record:", (await c.getAccountInfo(recordPda(call))) ? "present" : "none");
}
const sigs: Record<string, string> = {
  "claim_desk Bayern (win)": "5rX1TJorQZQat9gj7sQJGzrVurfMQr4vpdhzwBd4cT1pJfMu32waEu3mgbHzeTw8moCguVnAU25EsMupq1QXo512",
  "claim_unlocker Leipzig (loss) demo-user": "4n7ruDZ4xuUFNGfsocaKmD7z3qUfCVZEJ22Buvam11FSaoAr7UR1sTpM8pzs1VSC1oqfYC1WcwhQTWYwEs6AbAbH",
  "claim_unlocker Bayern (win) demo-user": "37GWTqL1TzxjrFdk1uFZT9MCv2ewTpNqL4VCjAWe2vViRnaJ8v3eJu8DR6w7eWPkvAYwLVsJNacdaSXLtwFFnQPZ",
  "close_call Leipzig": "2ZwfwNVNu2SMgYNSwHRu2zAih1VwoLFGKgFfadNBuHy4Z6ocKPHLymNSZsrijAmjZyi7mqyBTzL9tpzQWLj4RRUL",
};
for (const [k, s] of Object.entries(sigs)) {
  const tx = await c.getTransaction(s, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!tx) { console.log(k, "NOT FOUND"); continue; }
  const pre = new Map((tx.meta?.preTokenBalances ?? []).filter((b) => b.mint === mint).map((b) => [b.accountIndex, Number(b.uiTokenAmount.amount)]));
  const deltas = (tx.meta?.postTokenBalances ?? []).filter((b) => b.mint === mint).map((b) => `${b.owner?.slice(0, 8)} ${((Number(b.uiTokenAmount.amount) - (pre.get(b.accountIndex) ?? 0)) / 1e6).toFixed(2)}`);
  console.log(k, tx.meta?.err ? "FAILED" : "ok", "| mUSDC deltas:", deltas.join(", "));
}
process.exit(0);
