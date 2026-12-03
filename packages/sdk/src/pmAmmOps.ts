// Server-side pm-AMM operations for Precall markets (resolver + treasury keys), built on
// @pm-amm/sdk 0.2.0. Facts relied on (sparkfun-labs/pm-amm @ d5b407b):
// - Only the group/market authority can attach legs and resolve; resolution needs now >= end_ts
//   (group/resolve_group.rs:27). Our resolver key is that authority.
// - deposit_liquidity takes any signer, so the treasury is the only LP (deposit_liquidity.rs:31).
// - Group legs must seed at ~10000/leg_count bps: equal opening prices (attach_leg_to_group.rs:61).
// - withdraw_liquidity works any time before resolution and scales l_zero by the remaining share
//   fraction; with every share burned l_zero = 0 and every swap fails InsufficientLiquidity
//   (withdraw_liquidity.rs:141, swap.rs:144). That is how we close trading early.
// - pm-AMM has no pause/halt instruction.
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient, deriveLpPosition, randomU48 } from "@pm-amm/sdk";
import { estimateSwapOutput, i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  type TransactionInstruction,
} from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PM_AMM_PROGRAM_ID } from "./pmAmm.ts";

export const CU_DEFAULT = 400_000;
export const CU_HEAVY = 1_400_000;
export const LEG_NAMES = ["Home", "Draw", "Away"] as const;

const cu = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

export function pmClient(connection: Connection, signer: Keypair, collateralMint: PublicKey) {
  const provider = new AnchorProvider(connection, new Wallet(signer), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, collateralMint);
}

export interface CreatedGroup {
  groupId: number;
  group: PublicKey;
  legs: PublicKey[];
  endTs: number;
  signatures: string[];
}

/**
 * Creates a 3-leg (home/draw/away) group. The resolver is authority and fee payer; the treasury
 * co-signs each leg transaction as the only liquidity provider.
 */
export async function createOneXTwoGroup(opts: {
  connection: Connection;
  resolver: Keypair;
  treasury: Keypair;
  collateralMint: PublicKey;
  name: string;
  endTs: number;
  budgetPerLegRaw: bigint;
  legNames?: readonly string[];
}): Promise<CreatedGroup> {
  const { connection, resolver, treasury, collateralMint } = opts;
  const legNames = opts.legNames ?? LEG_NAMES;
  const client = pmClient(connection, resolver, collateralMint);
  const authority = resolver.publicKey;
  const groupId = randomU48();
  const group = client.groupPda(groupId);
  const legBps = Math.floor(10_000 / legNames.length);
  const signatures: string[] = [];

  signatures.push(
    await client.sendIxs([
      cu(CU_DEFAULT),
      await client.ix.initializeGroupMarket({ authority, groupId, endTs: opts.endTs, name: opts.name.slice(0, 60), legCount: legNames.length }),
    ]),
  );
  const legs: PublicKey[] = [];
  for (let i = 0; i < legNames.length; i++) {
    const marketId = randomU48();
    const market = client.marketPda(marketId);
    legs.push(market);
    const ixs: TransactionInstruction[] = [
      cu(CU_HEAVY),
      await client.ix.initializeMarket({ authority, marketId, endTs: opts.endTs, name: `${opts.name.slice(0, 40)} ${legNames[i]}`, initialPriceBps: legBps }),
      await client.ix.depositLiquidity({ signer: treasury.publicKey, market, amount: opts.budgetPerLegRaw }),
      await client.ix.attachLegToGroup({ authority, group, market, legIndex: i }),
    ];
    signatures.push(await client.sendIxs(ixs, [treasury]));
  }
  return { groupId, group, legs, endTs: opts.endTs, signatures };
}

export interface LegLiquidity {
  market: PublicKey;
  totalShares: bigint;
  treasuryShares: bigint;
  lZero: bigint;
  open: boolean;
}

/** Liquidity per leg. A leg with lZero == 0 cannot trade (swap requires l_zero > 0). */
export async function readLiquidity(connection: Connection, collateralMint: PublicKey, treasury: PublicKey, legs: PublicKey[]): Promise<LegLiquidity[]> {
  const client = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, collateralMint);
  const out: LegLiquidity[] = [];
  for (const market of legs) {
    const m = (await client.accounts.market.fetch(market)) as unknown as { totalLpShares: { toString(): string }; lZero: { toString(): string }; resolved: boolean };
    const lpPda = deriveLpPosition(PM_AMM_PROGRAM_ID, market, treasury);
    const lp = (await client.accounts.lpPosition.fetchNullable(lpPda)) as unknown as { shares: { toString(): string } } | null;
    const lZero = BigInt(m.lZero.toString());
    out.push({
      market,
      totalShares: BigInt(m.totalLpShares.toString()),
      treasuryShares: lp ? BigInt(lp.shares.toString()) : 0n,
      lZero,
      open: lZero > 0n && !m.resolved,
    });
  }
  return out;
}

/** Burns every treasury LP share on every leg (one tx per leg). Returns the signatures. */
export async function withdrawAllLiquidity(opts: { connection: Connection; treasury: Keypair; collateralMint: PublicKey; legs: PublicKey[] }): Promise<string[]> {
  const { connection, treasury, collateralMint } = opts;
  const client = pmClient(connection, treasury, collateralMint);
  const sigs: string[] = [];
  for (const l of await readLiquidity(connection, collateralMint, treasury.publicKey, opts.legs)) {
    if (l.treasuryShares === 0n) continue;
    const owner = treasury.publicKey;
    const pre = [client.yesMint(l.market), client.noMint(l.market)].map((mint) =>
      createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(mint, owner), owner, mint),
    );
    sigs.push(
      await client.sendIxs([
        cu(CU_HEAVY),
        ...pre,
        await client.ix.withdrawLiquidity({ signer: owner, market: l.market, sharesToBurn: l.treasuryShares }),
      ]),
    );
  }
  return sigs;
}

/** Redeems matched YES+NO pairs held by `owner` back to USDC on each leg. */
export async function redeemAllPairs(opts: { connection: Connection; owner: Keypair; collateralMint: PublicKey; legs: PublicKey[] }): Promise<string[]> {
  const { connection, owner, collateralMint } = opts;
  const client = pmClient(connection, owner, collateralMint);
  const sigs: string[] = [];
  for (const market of opts.legs) {
    const bal = async (mint: PublicKey) => {
      try {
        return BigInt((await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner.publicKey))).value.amount);
      } catch {
        return 0n;
      }
    };
    const yes = await bal(client.yesMint(market));
    const no = await bal(client.noMint(market));
    const pairs = yes < no ? yes : no;
    if (pairs === 0n) continue;
    sigs.push(await client.sendIxs([cu(CU_DEFAULT), await client.ix.redeemPair({ signer: owner.publicKey, market, amount: pairs })]));
  }
  return sigs;
}

// ---------------------------------------------------------------------------------------------
// Fair-priced launch. pm-AMM forces group legs to open at 10000/leg_count bps, so we open each
// leg with the smallest deposit pm-AMM allows (MIN_DEPOSIT = 1000 base units = 0.001 USDC,
// deposit_liquidity.rs:54-57), reprice with treasury swaps to the independent fair price, and only
// then add real liquidity (follow-up deposits keep the current price, deposit_liquidity.rs:92).
// No real liquidity ever sits at 33/33/33.

export const MIN_SEED_RAW = 1_000n;

export interface LegPrice {
  market: PublicKey;
  price: number; // YES price of the leg, 0..1
  lEff: number;
  reserveYes: number;
  reserveNo: number;
  endTs: number;
}

export async function readLegPrices(connection: Connection, collateralMint: PublicKey, legs: PublicKey[]): Promise<LegPrice[]> {
  const client = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, collateralMint);
  const now = Math.floor(Date.now() / 1000);
  const out: LegPrice[] = [];
  for (const market of legs) {
    const m = (await client.accounts.market.fetch(market)) as unknown as Record<string, { toString(): string }>;
    const endTs = Number(m.endTs!.toString());
    const lEff = i80f48ToNumber(m.lZero!) * Math.sqrt(Math.max(endTs - now, 1));
    const reserveYes = i80f48ToNumber(m.reserveYes!);
    const reserveNo = i80f48ToNumber(m.reserveNo!);
    out.push({ market, price: lEff > 0 ? priceFromReserves(reserveYes, reserveNo, lEff) : NaN, lEff, reserveYes, reserveNo, endTs });
  }
  return out;
}

/** Smallest USDC input (raw) that moves the leg's YES price to `target`, by bisection on the SDK curve. */
export function amountToPrice(leg: LegPrice, target: number): { side: "yes" | "no"; amountRaw: bigint } {
  const side: "yes" | "no" = target > leg.price ? "yes" : "no";
  const reached = (amt: number) => {
    const p = estimateSwapOutput(leg.reserveYes, leg.reserveNo, leg.lEff, amt, side).priceAfter;
    return side === "yes" ? p >= target : p <= target;
  };
  let lo = 0;
  let hi = Math.max(leg.reserveYes, leg.reserveNo, 1);
  while (!reached(hi) && hi < 1e15) hi *= 2;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (reached(mid)) hi = mid;
    else lo = mid;
  }
  return { side, amountRaw: BigInt(Math.ceil(hi)) };
}

async function ensureOutcomeAtas(client: PmAmmClient, owner: PublicKey, markets: PublicKey[]) {
  return markets.flatMap((m) =>
    [client.yesMint(m), client.noMint(m)].map((mint) =>
      createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(mint, owner), owner, mint),
    ),
  );
}

export interface FairLaunchResult extends CreatedGroup {
  targets: number[];
  finalPrices: number[];
  repriceSignatures: string[];
  liquiditySignatures: string[];
  /** Treasury USDC spent on repricing swaps (raw units), before any later redemption. */
  repriceCostRaw: bigint;
}

/**
 * Opens a 1X2 group at independent fair prices. `targets` are de-vigged probabilities for
 * home/draw/away (they must sum to ~1). Throws if any leg ends more than `tolerance` from target.
 */
export async function launchFairGroup(opts: {
  connection: Connection;
  resolver: Keypair;
  treasury: Keypair;
  collateralMint: PublicKey;
  name: string;
  endTs: number;
  targets: [number, number, number];
  liquidityPerLegRaw: bigint;
  tolerance?: number;
  onStep?: (step: string, sig: string) => void;
}): Promise<FairLaunchResult> {
  const tolerance = opts.tolerance ?? 0.01;
  const sum = opts.targets.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 1) > 0.005) throw new Error(`fair prices must sum to 1 (got ${sum.toFixed(4)})`);
  if (opts.targets.some((p) => p < 0.01 || p > 0.99)) throw new Error("fair prices must be within [0.01, 0.99]");

  // 1) Group + legs at the minimum seed.
  const created = await createOneXTwoGroup({ ...opts, budgetPerLegRaw: MIN_SEED_RAW });
  created.signatures.forEach((s, i) => opts.onStep?.(i === 0 ? "create group" : `create leg ${i - 1} (min seed)`, s));

  // 2) Reprice: treasury buys each leg toward its target; re-read and correct (max 3 rounds).
  const client = pmClient(opts.connection, opts.treasury, opts.collateralMint);
  const owner = opts.treasury.publicKey;
  const usdcAta = getAssociatedTokenAddressSync(opts.collateralMint, owner);
  const usdcBefore = BigInt((await opts.connection.getTokenAccountBalance(usdcAta)).value.amount);
  const repriceSignatures: string[] = [];
  let prices = await readLegPrices(opts.connection, opts.collateralMint, created.legs);
  // Outcome-token accounts first (one tx), then one swap per tx: three pm-AMM swaps exceed the
  // 1.4M CU per-transaction limit (simulated on devnet 2026-12-03: "exceeded CUs meter").
  const ataSig = await client.sendIxs([cu(CU_DEFAULT), ...(await ensureOutcomeAtas(client, owner, created.legs))]);
  repriceSignatures.push(ataSig);
  opts.onStep?.("reprice: create treasury outcome-token accounts", ataSig);
  for (let round = 0; round < 3; round++) {
    let swapped = false;
    for (let i = 0; i < 3; i++) {
      const leg = prices[i]!;
      if (Math.abs(leg.price - opts.targets[i]!) <= tolerance / 2) continue;
      const { side, amountRaw } = amountToPrice(leg, opts.targets[i]!);
      if (amountRaw <= 0n) continue;
      const sig = await client.sendIxs([
        cu(CU_HEAVY),
        await client.ix.swap({ signer: owner, market: leg.market, direction: side === "yes" ? "usdcToYes" : "usdcToNo", amountIn: amountRaw, minOutput: 0, creatorAuthority: opts.resolver.publicKey }),
      ]);
      repriceSignatures.push(sig);
      opts.onStep?.(`reprice round ${round + 1} leg ${i} (${side}, ${amountRaw} raw)`, sig);
      swapped = true;
    }
    if (!swapped) break;
    prices = await readLegPrices(opts.connection, opts.collateralMint, created.legs);
    if (prices.every((p, i) => Math.abs(p.price - opts.targets[i]!) <= tolerance / 2)) break;
  }
  const usdcAfter = BigInt((await opts.connection.getTokenAccountBalance(usdcAta)).value.amount);
  const off = prices.map((p, i) => Math.abs(p.price - opts.targets[i]!));
  if (off.some((d) => d > tolerance)) {
    throw new Error(`reprice failed: prices ${prices.map((p) => p.price.toFixed(4)).join("/")} vs targets ${opts.targets.join("/")}; no liquidity added`);
  }

  // 3) Real liquidity, only now that prices are fair.
  const liquiditySignatures: string[] = [];
  for (const market of created.legs) {
    const sig = await client.sendIxs([cu(CU_HEAVY), await client.ix.depositLiquidity({ signer: owner, market, amount: opts.liquidityPerLegRaw })]);
    liquiditySignatures.push(sig);
    opts.onStep?.("deposit liquidity", sig);
  }
  const finalPrices = (await readLegPrices(opts.connection, opts.collateralMint, created.legs)).map((p) => p.price);
  return { ...created, targets: opts.targets, finalPrices, repriceSignatures, liquiditySignatures, repriceCostRaw: usdcBefore - usdcAfter };
}

// ---------------------------------------------------------------------------------------------
// Market trading state for the UI. A leg with l_zero == 0 cannot trade at all (swap.rs:144), which
// is what our withdrawal at kickoff + 15 min produces. Show "closed" before anyone tries to trade.

export type TradingState = "open" | "closed" | "ended" | "resolved";

export const TRADING_COPY: Record<TradingState, string> = {
  open: "Trading open.",
  closed: "Trading closed for this market. Liquidity was withdrawn after kickoff. Keep your position until settlement: winning shares redeem 1 USDC each.",
  ended: "Trading ended. Waiting for the result.",
  resolved: "Market resolved. Winning shares redeem 1 USDC each.",
};

export async function tradingState(connection: Connection, collateralMint: PublicKey, legs: PublicKey[]): Promise<TradingState> {
  const client = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, collateralMint);
  const now = Math.floor(Date.now() / 1000);
  const ms = await Promise.all(legs.map((l) => client.accounts.market.fetch(l) as unknown as Promise<Record<string, { toString(): string } & boolean>>));
  if (ms.some((m) => m.resolved === true)) return "resolved";
  if (ms.some((m) => Number(m.endTs!.toString()) <= now)) return "ended";
  // Any leg without liquidity closes the whole 1X2 market: a partial book misprices the others.
  if (ms.some((m) => BigInt(m.lZero!.toString()) === 0n)) return "closed";
  return "open";
}
