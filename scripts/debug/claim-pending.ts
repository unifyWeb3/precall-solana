// Claim with every keys/fresh-run-* wallet that still holds an unlock on a settled call (the tester's
// claim step), printing the SOL change. Usage (from apps/web):
//   npx tsx --env-file=../../.env ../../scripts/debug/claim-pending.ts [site]
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { unlockPda } from "../../apps/web/lib/config.ts";
import { claimUnlockerIxs } from "../../apps/web/lib/tx.ts";

const site = process.argv[2] ?? "https://precall-solana.vercel.app";
const ROOT = path.resolve(import.meta.dirname, "../..");
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const settled = ((await (await fetch(`${site}/api/v1/calls?kind=practice`)).json()) as { calls: { id: string; status: string }[] }).calls.filter((c) => c.status === "settled");
const wallets = fs.readdirSync(path.join(ROOT, "keys")).filter((f) => /^fresh-run-\d+\.json$/.test(f));
let n = 0;
for (const f of wallets) {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "keys", f), "utf8"))));
  for (const c of settled) {
    const call = new PublicKey(c.id);
    if (!(await conn.getAccountInfo(unlockPda(call, kp.publicKey)))) continue;
    const before = await conn.getBalance(kp.publicKey, "confirmed");
    const sig = await sendAndConfirmTransaction(conn, new Transaction().add(...(await claimUnlockerIxs(conn, kp.publicKey, call))), [kp], { commitment: "confirmed" });
    const after = await conn.getBalance(kp.publicKey, "confirmed");
    console.log(`claim ${f.replace(".json", "")} on ${c.id.slice(0, 8)}: https://solscan.io/tx/${sig}?cluster=devnet (SOL change ${after - before} lamports)`);
    fs.appendFileSync(path.join(ROOT, "../research/OPS_LOG.md"), `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | CLAIM CHECK OK: ${f.replace(".json", "")} (ours) claim_unlocker on settled practice call ${c.id}, SOL change ${after - before} lamports | claim works after a round settles | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
    n++;
  }
}
console.log(`claims made: ${n}${n ? "" : " (no fresh-run wallet holds an unlock on a settled practice call)"}`);
process.exit(0);
