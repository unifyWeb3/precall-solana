// Debug: rebuild the reprice tx for an existing test group and simulate it (no state change).
import "dotenv/config";
import { ComputeBudgetProgram, PublicKey, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction as ata, getAssociatedTokenAddressSync as addr } from "@solana/spl-token";
import { amountToPrice, pmClient, readLegPrices } from "../../packages/sdk/src/pmAmmOps.ts";
import { loadKey } from "../keys.ts";
import { conn } from "../rpc.ts";
const PM = new PublicKey(process.env.PM_AMM_PROGRAM_ID!);
const MINT = new PublicKey(process.env.USDC_MINT!);
const c = conn();
const tx = await c.getTransaction(process.argv[2]!, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
const keys = tx!.transaction.message.getAccountKeys().staticAccountKeys;
let group: PublicKey | undefined;
for (const k of keys) { const a = await c.getAccountInfo(k); if (a?.owner.equals(PM) && a.data.length === 1188) group = k; }
const g = (await c.getAccountInfo(group!))!.data;
const legs = Array.from({ length: g[64]! }, (_, i) => new PublicKey(g.subarray(65 + 32 * i, 97 + 32 * i)));
console.log("group", group!.toBase58(), "legs", legs.map((l) => l.toBase58()));
const targets = process.argv.slice(3).map(Number);
const prices = await readLegPrices(c, MINT, legs);
console.log(prices.map((p) => ({ price: p.price, lEff: p.lEff, ry: p.reserveYes, rn: p.reserveNo })));
const treasury = loadKey("treasury"); const resolver = loadKey("resolver");
const client = pmClient(c, treasury, MINT);
const all = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }));
for (const m of legs) for (const mint of [client.yesMint(m), client.noMint(m)]) all.add(ata(treasury.publicKey, addr(mint, treasury.publicKey), treasury.publicKey, mint));
for (let i = 0; i < 3; i++) { const { side, amountRaw } = amountToPrice(prices[i]!, targets[i]!);
  all.add(await client.ix.swap({ signer: treasury.publicKey, market: legs[i]!, direction: side === "yes" ? "usdcToYes" : "usdcToNo", amountIn: amountRaw, minOutput: 0, creatorAuthority: resolver.publicKey })); }
all.feePayer = treasury.publicKey; all.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
try { console.log("tx bytes", all.serialize({ requireAllSignatures: false, verifySignatures: false }).length); } catch (e) { console.log("serialize error", (e as Error).message); }
const sa = await c.simulateTransaction(all);
console.log("FULL round0: err", JSON.stringify(sa.value.err), "cu", sa.value.unitsConsumed, (sa.value.logs ?? []).filter((l) => /Error|failed|exceeded/.test(l)).slice(-4));
console.log("prices", prices.map((p) => p.price));
for (let i = 0; i < 0; i++) {
  const { side, amountRaw } = amountToPrice(prices[i]!, targets[i]!);
  const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    await client.ix.swap({ signer: treasury.publicKey, market: legs[i]!, direction: side === "yes" ? "usdcToYes" : "usdcToNo", amountIn: amountRaw, minOutput: 0, creatorAuthority: resolver.publicKey }));
  t.feePayer = treasury.publicKey; t.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  const s = await c.simulateTransaction(t);
  console.log(`leg ${i} ${side} ${amountRaw}: err=${JSON.stringify(s.value.err)} cu=${s.value.unitsConsumed}`, (s.value.logs ?? []).filter((l) => /Error|error|failed|log:/.test(l)).slice(-4));
}
process.exit(0);
