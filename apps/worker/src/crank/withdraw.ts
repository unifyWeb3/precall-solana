// Withdraw first (wake-up rule, user 2026-12-05): every pm-AMM market where the treasury still
// has LP shares and whose kickoff + 15 min has passed gets its liquidity pulled before the worker
// does anything else. Markets are found on chain (the treasury's LpPosition accounts), not from a
// list, so a market whose call never published (gates failed after launch) is covered too.
// Kickoff: the call's lock_ts when a call exists on the group, else the fixture kickoff from the
// run records, else market end - 2h30 (markets end at kickoff + 2h30).
import { utils } from "@anchor-lang/core";
import { PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction, type Connection, type Keypair } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { PM_AMM_PROGRAM_ID } from "../../../../packages/sdk/src/pmAmm.ts";
import { readLegPrices, readLiquidity, withdrawAllLiquidity } from "../../../../packages/sdk/src/pmAmmOps.ts";
import { POST_KICKOFF_H } from "../sources/liquidity.ts";
import { REVEAL_TIMING } from "./reveal.ts";

// LpPosition: disc 8 | owner 32 | market 32 | shares u128 ...
const LP_DISC = Buffer.from([105, 241, 37, 200, 224, 2, 252, 90]);

export interface OverdueGroup {
  group: PublicKey;
  legs: PublicKey[];
  kickoffTs: number;
  dueTs: number;
  kickoffFrom: string;
}

export async function treasuryGroups(connection: Connection, mint: PublicKey, treasury: PublicKey): Promise<Map<string, { legs: PublicKey[]; endTs: number; resolved: boolean }>> {
  const pos = await connection.getProgramAccounts(PM_AMM_PROGRAM_ID, {
    commitment: "confirmed",
    filters: [{ memcmp: { offset: 0, bytes: utils.bytes.bs58.encode(LP_DISC) } }, { memcmp: { offset: 8, bytes: treasury.toBase58() } }],
  });
  const withShares = pos.filter((p) => {
    const d = p.account.data as Buffer;
    return d.readBigUInt64LE(72) > 0n || d.readBigUInt64LE(80) > 0n;
  });
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, mint);
  const groups = new Map<string, { legs: PublicKey[]; endTs: number; resolved: boolean }>();
  for (const p of withShares) {
    const market = new PublicKey((p.account.data as Buffer).subarray(40, 72));
    const m = (await pm.accounts.market.fetch(market)) as unknown as { group: PublicKey };
    const g = m.group.toBase58();
    if (groups.has(g) || m.group.equals(PublicKey.default)) continue;
    const gm = (await pm.accounts.groupMarket.fetch(m.group)) as unknown as { legs: PublicKey[]; legCount: number; endTs: { toString(): string }; resolved: boolean };
    groups.set(g, { legs: gm.legs.slice(0, gm.legCount), endTs: Number(gm.endTs.toString()), resolved: gm.resolved });
  }
  return groups;
}

export async function overdueWithdrawals(opts: { connection: Connection; mint: PublicKey; treasury: PublicKey; lockOf: (group: string) => number | undefined; kickoffOf: (group: string) => number | undefined; now?: number }): Promise<OverdueGroup[]> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const out: OverdueGroup[] = [];
  for (const [g, info] of await treasuryGroups(opts.connection, opts.mint, opts.treasury)) {
    if (info.resolved) continue; // resolved markets cannot trade; LP funds come back via claim_lp_residuals, not withdraw
    const lock = opts.lockOf(g);
    const kick = opts.kickoffOf(g);
    const [kickoffTs, from] = lock !== undefined ? [lock, "call lock_ts"] : kick !== undefined ? [kick, "fixture kickoff"] : [info.endTs - Math.round(POST_KICKOFF_H * 3600), "market end - 2h30"];
    const dueTs = kickoffTs + REVEAL_TIMING.withdrawAfterLockSecs;
    if (now >= dueTs) out.push({ group: new PublicKey(g), legs: info.legs, kickoffTs, dueTs, kickoffFrom: from });
  }
  return out.sort((a, b) => a.dueTs - b.dueTs);
}

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** Memo text recording the last prices before trading closed (read by the web's price board). */
export const closingMemo = (group: string, prices: number[], ts: number) => `precall-close v1 group=${group} p=${prices.map((p) => Math.round(p * 10_000)).join(",")} t=${ts}`;

/**
 * Records the prices just before the withdraw (once liquidity is gone the legs hold no price), then
 * withdraws. The memo is best effort: if it fails, the withdraw still runs.
 */
export async function withdrawGroup(opts: { connection: Connection; mint: PublicKey; treasury: Keypair; group?: PublicKey; legs: PublicKey[]; beforeSend?: () => void }): Promise<{ signatures: string[]; remaining: bigint; closing?: { signature?: string; error?: string } }> {
  opts.beforeSend?.();
  let closing: { signature?: string; error?: string } | undefined;
  if (opts.group) {
    try {
      const prices = (await readLegPrices(opts.connection, opts.mint, opts.legs)).map((l) => l.price);
      if (prices.length !== 3 || !prices.every((p) => Number.isFinite(p))) throw new Error("no live price to record");
      const memo = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: opts.treasury.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(closingMemo(opts.group.toBase58(), prices, Math.floor(Date.now() / 1000))) });
      closing = { signature: await sendAndConfirmTransaction(opts.connection, new Transaction().add(memo), [opts.treasury], { commitment: "confirmed" }) };
    } catch (e) {
      closing = { error: (e as Error).message.slice(0, 120) };
    }
  }
  const signatures = await withdrawAllLiquidity({ connection: opts.connection, treasury: opts.treasury, collateralMint: opts.mint, legs: opts.legs });
  const after = await readLiquidity(opts.connection, opts.mint, opts.treasury.publicKey, opts.legs);
  return { signatures, remaining: after.reduce((a, l) => a + l.treasuryShares, 0n), closing };
}
