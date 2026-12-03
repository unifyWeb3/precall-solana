// Treasury top-up from the pm-AMM devnet faucet (1000 mUSDC per wallet per hour): claim for every
// project wallet, then move everything above each wallet's floor to the treasury. Devnet only.
// Why: the liquidity gate (10 mUSDC tail moves <= 5 pts at kickoff) needs ~200-500 mUSDC per leg.
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PublicKey, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { KEY_NAMES, loadKey, type KeyName } from "./keys.ts";
import { conn } from "./rpc.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const FAUCET = process.env.PM_AMM_FAUCET_URL!;
const MINT = new PublicKey(process.env.USDC_MINT!);
const OPS_LOG = path.resolve(import.meta.dirname, "..", "research", "OPS_LOG.md");
const U = 1_000_000;
// mUSDC each wallet keeps (desks keep everything: bonds).
const FLOOR: Partial<Record<KeyName, number>> = { "desk-sharp": Infinity, "desk-volume": Infinity, "desk-test-a": Infinity, "desk-test-b": Infinity, relayer: 200, "demo-user": 100, "demo-user-2": 100 };
const SKIP: KeyName[] = ["precall-program", "treasury"];
const c = conn();
const treasury = loadKey("treasury");
const log = (what: string, sig: string) => {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | treasury top-up for market liquidity | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
  console.log(what);
};
const ata = (o: PublicKey) => getAssociatedTokenAddressSync(MINT, o);
const bal = async (o: PublicKey) => ((await c.getAccountInfo(ata(o))) ? BigInt((await c.getTokenAccountBalance(ata(o))).value.amount) : 0n);

for (const k of [...KEY_NAMES.filter((k) => !SKIP.includes(k)), "treasury" as KeyName]) {
  const pk = loadKey(k).publicKey;
  const res = await fetch(FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: pk.toBase58() }) });
  const body = (await res.json().catch(() => ({}))) as { signature?: string; amount?: number; error?: string };
  if (res.ok && body.signature) log(`pm-AMM faucet: ${body.amount} mUSDC to ${k}`, body.signature);
  else console.log(`${k}: faucet ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
  if (k === "treasury") continue;
  const floor = FLOOR[k] ?? 0;
  if (floor === Infinity) continue;
  const b = await bal(pk);
  const excess = b - BigInt(floor * U);
  if (excess <= 0n) continue;
  if ((await c.getBalance(pk)) < 10_000) { console.log(`${k}: no SOL for fees, left ${b}`); continue; }
  const owner = loadKey(k);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(owner.publicKey, ata(treasury.publicKey), treasury.publicKey, MINT),
    createTransferInstruction(ata(pk), ata(treasury.publicKey), pk, excess),
  );
  const sig = await c.sendTransaction(tx, [owner]);
  await c.confirmTransaction(sig, "confirmed");
  log(`sweep ${Number(excess) / U} mUSDC ${k} -> treasury`, sig);
}
console.log(`treasury: ${Number(await bal(treasury.publicKey)) / U} mUSDC`);
process.exit(0);
