// Make and fund one of OUR test wallets (0.01 SOL from upgrade-authority, 25 test USDC from the
// treasury), saved to keys/<name>.json. Used by browser tests of the practice wallet, which load
// this key into the page's localStorage. Prints only the address.
// usage (from apps/web): npx tsx --env-file=../../.env ../../scripts/debug/fund-test-wallet.ts <name>
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { USDC_MINT } from "../../apps/web/lib/config.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const name = process.argv[2];
if (!name || !/^[a-z0-9-]+$/.test(name)) throw new Error("usage: fund-test-wallet.ts <name>");
const keyFile = path.join(ROOT, "keys", `${name}.json`);
if (fs.existsSync(keyFile)) throw new Error(`${keyFile} exists`);
const conn = new Connection(process.env.RPC_URLS!.split(",")[0]!, "confirmed");
const load = (f: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(ROOT, "keys", f), "utf8"))));
const kp = Keypair.generate();
fs.writeFileSync(keyFile, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
const w = kp.publicKey;
const ua = load("upgrade-authority.json");
const treasury = load("treasury.json");
const s1 = await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: w, lamports: 10_000_000 })), [ua], { commitment: "confirmed" });
const s2 = await sendAndConfirmTransaction(conn, new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, getAssociatedTokenAddressSync(USDC_MINT, w), w, USDC_MINT), createTransferInstruction(getAssociatedTokenAddressSync(USDC_MINT, treasury.publicKey), getAssociatedTokenAddressSync(USDC_MINT, w), treasury.publicKey, 25_000_000n)), [treasury], { commitment: "confirmed" });
console.log(`address ${w.toBase58()}\nsol ${s1}\nusdc ${s2}`);
