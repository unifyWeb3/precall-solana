// Claim check (user rule, 2026-12-07): one of OUR wallets (keys/round-tester.json, listed as ours in
// HOUSE_WALLETS / OWN_WALLETS, never counted in traction) unlocks and backs every practice round
// while it is open, and claims once the round settles, through the same instruction builders the
// site uses. Every claim signature goes to OPS_LOG; a failed claim is CRITICAL (P0).
import { PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { claimUnlockerIxs, tailIxs, unlockIxs } from "../../../web/lib/tx.ts";
import { deskPda, unlockPda } from "../../../../packages/sdk/src/pda.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import type { CrankCtx } from "../crank/settle.ts";
import { PRACTICE_DESK_KEY, type Round } from "./rounds.ts";

const BACK_RAW = 2_000_000; // 2 test USDC
const SOL_LOW = 0.02e9;
const SOL_FILL = 0.05e9;
const USDC_LOW = 20_000_000n;
const USDC_FILL = 100_000_000n;

async function fund(ctx: CrankCtx, t: Keypair): Promise<void> {
  const sol = await ctx.connection.getBalance(t.publicKey, "confirmed");
  if (sol < SOL_LOW) {
    const ua = loadKey("upgrade-authority");
    ctx.beforeSend();
    ctx.tx(`fund round-tester ${(SOL_FILL - sol) / 1e9} SOL from upgrade-authority (claim check wallet, ours)`, await sendAndConfirmTransaction(ctx.connection, new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: t.publicKey, lamports: SOL_FILL - sol })), [ua], { commitment: "confirmed" }));
  }
  const ata = getAssociatedTokenAddressSync(ctx.mint, t.publicKey);
  const bal = (await ctx.connection.getAccountInfo(ata)) ? BigInt((await ctx.connection.getTokenAccountBalance(ata, "confirmed")).value.amount) : 0n;
  if (bal < USDC_LOW) {
    const tr = loadKey("treasury");
    ctx.beforeSend();
    ctx.tx(`fund round-tester ${Number(USDC_FILL - bal) / 1e6} test USDC from treasury (claim check wallet, ours)`, await sendAndConfirmTransaction(ctx.connection, new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(tr.publicKey, ata, t.publicKey, ctx.mint), createTransferInstruction(getAssociatedTokenAddressSync(ctx.mint, tr.publicKey), ata, tr.publicKey, USDC_FILL - bal)), [tr], { commitment: "confirmed" }));
  }
}

const send = (ctx: CrankCtx, t: Keypair, ixs: TransactionInstruction[]) => {
  ctx.beforeSend();
  return sendAndConfirmTransaction(ctx.connection, new Transaction().add(...ixs), [t], { commitment: "confirmed" });
};

/** Join open rounds (unlock + back), claim settled ones. Each round on its own; never throws. */
export async function roundTester(ctx: CrankCtx, rounds: Round[], callState: Map<string, { lockTs: number; result: string } | null>): Promise<string[]> {
  const out: string[] = [];
  const t = loadKey("round-tester");
  const desk = deskPda(loadKey(PRACTICE_DESK_KEY).publicKey);
  for (const r of rounds) {
    const st = callState.get(r.call);
    if (!st) continue; // closed or unreadable
    const call = new PublicKey(r.call);
    const has = Boolean(await ctx.connection.getAccountInfo(unlockPda(call, t.publicKey)));
    try {
      if (!has && st.result === "none" && ctx.now < st.lockTs - 120) {
        await fund(ctx, t);
        ctx.tx(`PRACTICE ROUND ${r.round} round-tester unlock (claim check wallet, ours)`, await send(ctx, t, await unlockIxs(ctx.connection, t.publicKey, call, desk)));
        const leg = new PublicKey(r.legs[0]!);
        ctx.tx(`PRACTICE ROUND ${r.round} round-tester back 2 test USDC on Home (claim check wallet, ours)`, await send(ctx, t, await tailIxs(ctx.connection, t.publicKey, leg, BACK_RAW)));
        out.push(`#${r.round} tester joined`);
      } else if (has && st.result !== "none") {
        const sig = await send(ctx, t, await claimUnlockerIxs(ctx.connection, t.publicKey, call));
        ctx.tx(`PRACTICE ROUND ${r.round} CLAIM CHECK OK: round-tester claim_unlocker after settle (${st.result})`, sig);
        out.push(`#${r.round} claim ok`);
      }
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0]!.slice(0, 160);
      if (has && st.result !== "none") {
        await ctx.critical(`claim-check:${r.call}`, `P0 CLAIM CHECK FAILED on practice round ${r.round} (call ${r.call}): ${msg}`);
        out.push(`#${r.round} CLAIM FAILED: ${msg}`);
      } else out.push(`#${r.round} tester join failed: ${msg}`);
    }
  }
  return out;
}
