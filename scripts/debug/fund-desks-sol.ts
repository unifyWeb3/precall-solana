// Top up the real desks with devnet SOL from upgrade-authority (backup account rent 0.0217 SOL per call).
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { SystemProgram, Transaction } from "@solana/web3.js";
import { loadKey } from "../keys.ts";
import { conn } from "../rpc.ts";
if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const c = conn();
const ua = loadKey("upgrade-authority");
for (const k of ["desk-sharp", "desk-volume"] as const) {
  const to = loadKey(k).publicKey;
  const sig = await c.sendTransaction(new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: to, lamports: 1e9 })), [ua]);
  await c.confirmTransaction(sig, "confirmed");
  fs.appendFileSync(path.resolve(import.meta.dirname, "../../research/OPS_LOG.md"), `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | fund ${k} 1 devnet SOL from upgrade-authority | reveal-backup rent 0.0217 SOL per call; desks had 0.199 SOL (~9 calls) | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
  console.log(k, sig, (await c.getBalance(to)) / 1e9);
}
process.exit(0);
