// Practice-round job: runs LAST in the tick, after every real-call job. Each part is caught on its
// own, so a failing round never blocks real work (and the real jobs never see practice markets:
// the generic withdraw skips them, the registry never lists them).
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { readLiquidity } from "../../../../packages/sdk/src/pmAmmOps.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import { REVEAL_TIMING } from "../crank/reveal.ts";
import { withdrawThenReveal } from "../crank/reveal.ts";
import { resolveGroups, settleCalls, type CrankCtx } from "../crank/settle.ts";
import { withdrawGroup } from "../crank/withdraw.ts";
import { Lease } from "../runtime/lease.ts";
import { roundTester } from "./tester.ts";
import { listRounds, openRound, roundDue, roundGroups, PRACTICE_DESK_KEY } from "./rounds.ts";

/** The resolver also signs REAL results: a round opens only if the resolver keeps this much after it. */
export const RESOLVER_RESERVE_LAMPORTS = 0.3e9;
/** A round costs the resolver ~0.085 SOL of pm-AMM market rent (measured, round 1). */
export const ROUND_RESOLVER_COST_LAMPORTS = 0.1e9;
/** Upgrade-authority keeps this much (its 1 SOL floor + one web-faucet refill) after topping up the resolver. */
const UA_KEEP_LAMPORTS = 1.5e9;

/** Resolver SOL for one more round, topped up from upgrade-authority when possible. False = don't open. */
async function resolverReady(ctx: CrankCtx): Promise<{ ok: boolean; note: string }> {
  const resolver = loadKey("resolver").publicKey;
  const need = RESOLVER_RESERVE_LAMPORTS + ROUND_RESOLVER_COST_LAMPORTS;
  const bal = await ctx.connection.getBalance(resolver, "confirmed");
  if (bal >= need) return { ok: true, note: "" };
  const ua = loadKey("upgrade-authority");
  const amount = 0.6e9 - bal;
  const uaBal = await ctx.connection.getBalance(ua.publicKey, "confirmed");
  if (uaBal - amount < UA_KEEP_LAMPORTS) return { ok: false, note: `resolver ${(bal / 1e9).toFixed(3)} SOL and upgrade-authority ${(uaBal / 1e9).toFixed(3)} SOL: no round (resolver reserve kept for real results)` };
  ctx.beforeSend();
  const sig = await sendAndConfirmTransaction(ctx.connection, new Transaction().add(SystemProgram.transfer({ fromPubkey: ua.publicKey, toPubkey: resolver, lamports: amount })), [ua], { commitment: "confirmed" });
  ctx.tx(`top up resolver ${(amount / 1e9).toFixed(3)} SOL from upgrade-authority (practice-round market rent; reserve ${RESOLVER_RESERVE_LAMPORTS / 1e9} SOL kept for real results)`, sig);
  return { ok: true, note: "resolver topped up" };
}

export async function practiceJob(ctx: CrankCtx): Promise<string> {
  const out: string[] = [];
  const rounds = listRounds();
  const groups = roundGroups(rounds);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reader: any = new Program(idl as never, new AnchorProvider(ctx.connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
  const treasury = loadKey("treasury");

  // 1) Close trading (with the closing-price memo) and reveal, from lock + 15 min.
  for (const r of rounds) {
    try {
      const a = await reader.account.call.fetchNullable(new PublicKey(r.call));
      if (!a || a.revealed || ctx.now < r.lockTs + REVEAL_TIMING.withdrawAfterLockSecs) continue;
      const legs = r.legs.map((l) => new PublicKey(l));
      if ((await readLiquidity(ctx.connection, ctx.mint, treasury.publicKey, legs)).some((l) => l.treasuryShares > 0n)) {
        const w = await withdrawGroup({ connection: ctx.connection, mint: ctx.mint, treasury, group: new PublicKey(r.group), legs, beforeSend: ctx.beforeSend });
        if (w.closing?.signature) ctx.tx(`PRACTICE ROUND ${r.round} closing-price memo`, w.closing.signature);
        for (const s of w.signatures) ctx.tx(`PRACTICE ROUND ${r.round} withdraw treasury liquidity (trading closed)`, s);
      }
      const rv = await withdrawThenReveal({ connection: ctx.connection, mint: ctx.mint, treasury, desk: loadKey(PRACTICE_DESK_KEY), call: new PublicKey(r.call), beforeSend: ctx.beforeSend, log: (w, s) => ctx.tx(`PRACTICE ROUND ${r.round} ${w}`, s) });
      out.push(`#${r.round} ${rv.status}`);
    } catch (e) {
      out.push(`#${r.round} close/reveal failed (${(e as Error).message.slice(0, 100)}); next tick retries`);
    }
  }
  // 2) Resolve (block-hash rule) and settle through the normal crank.
  const active = groups; // resolveGroups / settleCalls skip what is done
  try {
    const r = await resolveGroups(ctx, active);
    out.push(...r.filter((x) => !/practice result at/.test(x)));
  } catch (e) {
    out.push(`resolve failed (${(e as Error).message.slice(0, 100)})`);
  }
  try {
    out.push(...(await settleCalls(ctx, active)));
  } catch (e) {
    out.push(`settle failed (${(e as Error).message.slice(0, 100)})`);
  }
  // 2b) Claim check: our round-tester wallet joins open rounds and claims settled ones (P0 on failure).
  try {
    const state = new Map<string, { lockTs: number; result: string } | null>();
    for (const r of rounds) {
      const a = await reader.account.call.fetchNullable(new PublicKey(r.call));
      state.set(r.call, a ? { lockTs: Number(a.lockTs), result: Object.keys(a.result)[0]! } : null);
    }
    out.push(...(await roundTester(ctx, rounds, state)));
  } catch (e) {
    out.push(`round-tester failed (${(e as Error).message.slice(0, 100)})`);
  }
  // 3) Open a new round when due (every 4 h, at most 2 open, until Dec 16).
  try {
    let open = 0;
    for (const r of rounds) {
      const a = await reader.account.call.fetchNullable(new PublicKey(r.call));
      if (a && Object.keys(a.result)[0] === "none") open++;
    }
    const last = rounds.length ? Math.max(...rounds.map((r) => r.openedAt)) : null;
    const ready = roundDue({ now: ctx.now, lastOpenedAt: last, openCount: open }) ? await resolverReady(ctx) : null;
    if (ready && !ready.ok) out.push(ready.note);
    else if (ready) {
      const lease = new Lease("markets");
      const busy = await lease.acquire();
      if (busy) out.push(`round due but markets lease held by ${busy.holder}`);
      else {
        try {
          const n = (rounds.length ? Math.max(...rounds.map((r) => r.round)) : 0) + 1;
          const r = await openRound({ connection: ctx.connection, mint: ctx.mint, round: n, beforeSend: ctx.beforeSend, tx: ctx.tx });
          out.push(`opened round #${r.round}: lock ${new Date(r.lockTs * 1000).toISOString().slice(11, 16)}Z, end ${new Date(r.endTs * 1000).toISOString().slice(11, 16)}Z`);
        } finally {
          await lease.release();
        }
      }
    } else out.push(`${open} open`);
  } catch (e) {
    out.push(`open round failed (${(e as Error).message.slice(0, 160)}); retries next tick`);
  }
  return out.join("; ");
}

/** Groups of practice rounds: the generic withdraw skips them (the practice job closes them after real work). */
export const practiceRoundGroupSet = () => new Set(listRounds().map((r) => r.group));
