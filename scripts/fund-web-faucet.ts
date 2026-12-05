// Fund the web-faucet devnet key (the site's SOL drip) from upgrade-authority, up to 1 SOL.
// Keeps upgrade-authority >= 1 SOL. Logs to OPS_LOG. Never prints a secret.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { SystemProgram, Transaction } from "@solana/web3.js";
import { loadKey } from "./keys.ts";
import { conn } from "./rpc.ts";
if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const c = conn();
const ua = loadKey("upgrade-authority");
const wf = loadKey("web-faucet").publicKey;
const have = await c.getBalance(wf);
const need = 1e9 - have;
if (need <= 0) {
  console.log(`web-faucet ${wf.toBase58()} already has ${have / 1e9} SOL`);
  process.exit(0);
}
if ((await c.getBalance(ua.publicKey)) - need < 1e9) throw new Error("upgrade-authority would drop below 1 SOL; not funding");
const sig = await c.sendTransaction(new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: wf, lamports: need })), [ua]);
await c.confirmTransaction(sig, "confirmed");
fs.appendFileSync(path.resolve(import.meta.dirname, "../research/OPS_LOG.md"), `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | fund web-faucet ${wf.toBase58()} ${(need / 1e9).toFixed(3)} SOL from upgrade-authority | site "Get test funds" SOL drip (user decision 2026-12-05) | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
console.log(`web-faucet ${wf.toBase58()} funded: ${sig} -> ${(await c.getBalance(wf)) / 1e9} SOL`);
process.exit(0);
