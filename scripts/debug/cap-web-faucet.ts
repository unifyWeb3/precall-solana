// Brings the web-faucet wallet down to its 0.5 SOL cap by returning the excess to upgrade-authority
// (project wallets only). Logs to OPS_LOG.
import "dotenv/config";
import fs from "node:fs";
import { SystemProgram, Transaction } from "@solana/web3.js";
import { loadKey } from "../keys.ts";
import { conn } from "../rpc.ts";
const CAP = 0.5e9;
const c = conn();
const f = loadKey("web-faucet");
const ua = loadKey("upgrade-authority");
const bal = await c.getBalance(f.publicKey, "confirmed");
const excess = bal - CAP;
if (excess <= 10_000) { console.log(`web-faucet ${bal / 1e9} SOL: at or under cap`); process.exit(0); }
const sig = await c.sendTransaction(new Transaction().add(SystemProgram.transfer({ fromPubkey: f.publicKey, toPubkey: ua.publicKey, lamports: excess - 5_000 })), [f]);
await c.confirmTransaction(sig, "confirmed");
const after = await c.getBalance(f.publicKey, "confirmed");
fs.appendFileSync("research/OPS_LOG.md", `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | return ${((excess - 5000) / 1e9).toFixed(4)} SOL web-faucet -> upgrade-authority (web-faucet now ${(after / 1e9).toFixed(4)} SOL) | user rule 2026-12-06: cap the site faucet wallet at 0.5 SOL so a drain loses at most that | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
console.log(`returned ${((excess - 5000) / 1e9).toFixed(4)} SOL; web-faucet now ${(after / 1e9).toFixed(4)} SOL; ${sig}`);
process.exit(0);
