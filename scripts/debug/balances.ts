// Prints SOL and mUSDC balances of the project wallets (addresses + amounts only).
import "dotenv/config";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { KEY_NAMES, loadKey, keyPath } from "../keys.ts";
import fs from "node:fs";
import { conn } from "../rpc.ts";
const c = conn();
const mint = new PublicKey(process.env.USDC_MINT!);
for (const k of KEY_NAMES) {
  if (!fs.existsSync(keyPath(k))) continue;
  const pk = loadKey(k).publicKey;
  const a = getAssociatedTokenAddressSync(mint, pk);
  const t = (await c.getAccountInfo(a)) ? (await c.getTokenAccountBalance(a)).value.uiAmountString : "0";
  console.log(k.padEnd(18), pk.toBase58(), ((await c.getBalance(pk)) / 1e9).toFixed(4), "SOL", t, "mUSDC");
}
process.exit(0);
