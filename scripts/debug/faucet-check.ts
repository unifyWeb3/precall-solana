// Faucet check with brand-new wallets (keys saved under keys/ so leftover test funds can be swept).
//   tsx scripts/debug/faucet-check.ts <base url> <name> [fake-ip]   (fake-ip only works locally)
import "dotenv/config";
import fs from "node:fs";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { conn } from "../rpc.ts";
const [base, name, fakeIp] = process.argv.slice(2);
const file = `keys/${name}.json`;
const kp = fs.existsSync(file) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")))) : Keypair.generate();
if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
const c = conn();
const mint = new PublicKey(process.env.USDC_MINT!);
const bal = async () => [(await c.getBalance(kp.publicKey, "confirmed")) / LAMPORTS_PER_SOL, await c.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, kp.publicKey)).then((b) => b.value.uiAmountString).catch(() => "0")];
console.log(name, kp.publicKey.toBase58(), "before:", await bal());
const r = await fetch(`${base}/api/faucet`, { method: "POST", headers: { "content-type": "application/json", ...(fakeIp ? { "x-real-ip": fakeIp } : {}) }, body: JSON.stringify({ wallet: kp.publicKey.toBase58() }) });
console.log("HTTP", r.status, r.headers.get("cache-control"), JSON.stringify(await r.json()));
await new Promise((res) => setTimeout(res, 3000));
console.log(name, "after:", await bal());
process.exit(0);
