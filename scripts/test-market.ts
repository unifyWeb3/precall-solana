// Devnet end-to-end test of the market lifecycle before the worker uses it:
//   1. launch a 1X2 group at independent fair prices (min seed -> reprice -> real liquidity)
//   2. assert every leg is within 1 point of target; record the treasury's repricing cost
//   3. a user tail trade on the favourite
//   4. treasury withdraws all liquidity (the kickoff + 15 min step)
//   5. assert trading is closed (l_zero == 0 on every leg, a swap simulation fails)
//   6. treasury redeems YES+NO pairs back to USDC
// Every transaction goes to research/OPS_LOG.md; the full result to research/evidence/.
// Usage: tsx scripts/test-market.ts [league] [espnEventId]   (default eng.1 401879213, CHE v LIV)
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { ComputeBudgetProgram, PublicKey, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { launchFairGroup, pmClient, readLegPrices, readLiquidity, redeemAllPairs, withdrawAllLiquidity } from "../packages/sdk/src/pmAmmOps.ts";
import { fairPriceFromEspnSummary, fetchEspnSummary } from "../apps/worker/src/sources/fairPrice.ts";
import { loadKey } from "./keys.ts";
import { conn } from "./rpc.ts";

if ((process.env.CLUSTER ?? "devnet") !== "devnet") throw new Error("devnet only");
const ROOT = path.resolve(import.meta.dirname, "..");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const MINT = new PublicKey(process.env.USDC_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const [league = "eng.1", eventId = "401879213"] = process.argv.slice(2);
const LIQUIDITY_PER_LEG_RAW = 20_000_000n; // 20 mUSDC: small seed (see README trust model)
const TEST_DURATION_SECS = 20 * 60; // test market: end soon so resolution can be exercised later

const ex = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const log = (what: string, why: string, proof: string) => {
  const row = `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | ${why} | ${proof} |\n`;
  fs.appendFileSync(OPS_LOG, row);
  console.log(row.trim());
};
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

const connection = conn();
const resolver = loadKey("resolver");
const treasury = loadKey("treasury");
const user = loadKey("demo-user");

const summary = (await fetchEspnSummary(league, eventId)).body;
const fair = fairPriceFromEspnSummary(summary);
assert(fair, `no bookmaker odds for ${eventId}`);
console.log(`fair price (${fair.source}): ${fair.probs.map((p) => p.toFixed(4)).join(" / ")}, overround ${(fair.overround * 100).toFixed(1)}%`);

const endTs = Math.floor(Date.now() / 1000) + TEST_DURATION_SECS;
const launch = await launchFairGroup({
  connection,
  resolver,
  treasury,
  collateralMint: MINT,
  name: `PRECALL TEST ${eventId}`,
  endTs,
  targets: fair.probs,
  liquidityPerLegRaw: LIQUIDITY_PER_LEG_RAW,
  onStep: (step, sig) => log(`test market ${eventId}: ${step}`, "fair-price launch test", ex(sig)),
});
const offPts = launch.finalPrices.map((p, i) => Math.abs(p - launch.targets[i]!) * 100);
console.log(`group ${launch.group.toBase58()} legs ${launch.legs.map((l) => l.toBase58()).join(", ")}`);
console.log(`final ${launch.finalPrices.map((p) => p.toFixed(4)).join("/")} target ${launch.targets.map((p) => p.toFixed(4)).join("/")} off(pts) ${offPts.map((x) => x.toFixed(2)).join("/")}`);
assert(offPts.every((x) => x <= 1), "every leg within 1 point of target after liquidity");
log(`test market ${eventId}: prices ${launch.finalPrices.map((p) => (p * 100).toFixed(1)).join("/")} vs fair ${launch.targets.map((p) => (p * 100).toFixed(1)).join("/")}; repricing cost ${Number(launch.repriceCostRaw) / 1e6} mUSDC (before redemption)`, "assert <= 1 pt", `group ${launch.group.toBase58()}`);

// Tail trade by a user on the favourite leg.
const fav = launch.targets.indexOf(Math.max(...launch.targets));
const userClient = pmClient(connection, user, MINT);
const favLeg = launch.legs[fav]!;
const tailIxs = [
  ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
  ...[userClient.yesMint(favLeg), userClient.noMint(favLeg)].map((m) =>
    createAssociatedTokenAccountIdempotentInstruction(user.publicKey, getAssociatedTokenAddressSync(m, user.publicKey), user.publicKey, m),
  ),
  await userClient.ix.swap({ signer: user.publicKey, market: favLeg, direction: "usdcToYes", amountIn: 2_000_000n, minOutput: 0, creatorAuthority: resolver.publicKey }),
];
const tailSig = await userClient.sendIxs(tailIxs);
log(`test market ${eventId}: demo-user tail trade 2 mUSDC -> YES on leg ${fav}`, "pm-AMM volume through a tail", ex(tailSig));

// Withdraw all treasury liquidity (the worker does this at kickoff + 15 min).
const wSigs = await withdrawAllLiquidity({ connection, treasury, collateralMint: MINT, legs: launch.legs });
for (const s of wSigs) log(`test market ${eventId}: treasury withdraw_liquidity (all shares)`, "close trading after desk positions", ex(s));
const liq = await readLiquidity(connection, MINT, treasury.publicKey, launch.legs);
assert(liq.every((l) => !l.open && l.lZero === 0n), `trading closed on every leg (lZero ${liq.map((l) => l.lZero).join(",")})`);

// A swap after withdrawal must fail (simulate only).
const probe = new Transaction().add(
  ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
  await userClient.ix.swap({ signer: user.publicKey, market: favLeg, direction: "usdcToYes", amountIn: 1_000_000n, minOutput: 0, creatorAuthority: resolver.publicKey }),
);
probe.feePayer = user.publicKey;
probe.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
const sim = await connection.simulateTransaction(probe);
const simErr = JSON.stringify(sim.value.err);
const insufficient = (sim.value.logs ?? []).some((l) => /InsufficientLiquidity/.test(l));
assert(sim.value.err && insufficient, `swap after withdraw must fail with InsufficientLiquidity (err ${simErr})`);
log(`test market ${eventId}: swap after withdraw simulated -> fails InsufficientLiquidity`, "trading closed check", `err ${simErr}`);

const rSigs = await redeemAllPairs({ connection, owner: treasury, collateralMint: MINT, legs: launch.legs });
for (const s of rSigs) log(`test market ${eventId}: treasury redeem_pair`, "recover USDC from YES+NO pairs", ex(s));

const pricesAfter = await readLegPrices(connection, MINT, launch.legs);
const out = {
  eventId,
  league,
  fair,
  group: launch.group.toBase58(),
  legs: launch.legs.map((l) => l.toBase58()),
  endTs,
  finalPrices: launch.finalPrices,
  offPts,
  repriceCostRaw: launch.repriceCostRaw.toString(),
  signatures: { create: launch.signatures, reprice: launch.repriceSignatures, liquidity: launch.liquiditySignatures, tail: tailSig, withdraw: wSigs, redeem: rSigs },
  afterWithdraw: liq.map((l) => ({ market: l.market.toBase58(), lZero: l.lZero.toString(), totalShares: l.totalShares.toString() })),
  swapAfterWithdraw: { err: sim.value.err, insufficientLiquidityLog: insufficient },
  pricesAfterWithdraw: pricesAfter.map((p) => p.price),
};
const file = path.join(ROOT, `research/evidence/market-test-${eventId}-${Date.now()}.json`);
fs.writeFileSync(file, JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
console.log(`PASS. Result: ${path.relative(ROOT, file)}`);
process.exit(0);
