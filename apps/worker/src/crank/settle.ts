// Settlement crank for every call in the run records (real calls and REHEARSAL calls), in order:
//   demo-user unlock (before lock) -> [withdraw + reveal: reveal.ts] -> resolve the pm-AMM group
//   from two result sources -> observe_resolution -> settlement delay -> settle -> desk claim ->
//   unlocker claims -> close_call -> close_backup.
// Every step re-reads chain state first, so a rerun (or a tick after a laptop sleep) only does
// what is still missing. A failing step backs off per call/group (1, 2, 4 ... 15 min); result
// lookups retry every 5 min. Money only moves through program instructions; the worker signs
// as relayer (permissionless steps), resolver (pm-AMM resolution), desk (close_backup) and
// demo-user (its own unlock).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction, type Connection, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { backupPda, configPda, deskPda, recordPda, unlockPda, vaultPda, viewPda } from "../../../../packages/sdk/src/pda.ts";
import { PM_AMM_PROGRAM_ID } from "../../../../packages/sdk/src/pmAmm.ts";
import { pmClient, readLiquidity } from "../../../../packages/sdk/src/pmAmmOps.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import { RUN_DIR } from "../runtime/lease.ts";
import { allReadings, decide, RESULT_EARLIEST_SECS, resultMemo, type Decision, type Reading, type Source, type SourceError } from "../results/sources.ts";
import { PRACTICE_RESOLVE_DELAY_SECS, firstBlockAtOrAfter, resultLeg, resultMemoText } from "../practice/rounds.ts";
import type { RegGroup } from "../results/registry.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const STATE_FILE = path.join(RUN_DIR, "crank-state.json");
export const RESOLUTIONS_DIR = path.join(ROOT, "research/evidence/resolutions");
/** Result lookups (and CRITICAL repeats) every 5 min. */
export const RESULT_RETRY_SECS = 5 * 60;
/** Other unlockers (testers) claim from the web app; after this the worker claims for them (funds go to their own token account). */
export const TESTER_CLAIM_GRACE_SECS = 24 * 3600;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const program = (connection: Connection, kp: Keypair): Any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" }));
const resultOf = (c: Any) => Object.keys(c.result)[0] as "none" | "win" | "loss" | "noReveal" | "void";

// ---- per-key backoff + result-lookup state ----
interface KeyState {
  fails?: number;
  nextTryAt?: number;
  lastError?: string;
  firstFinalSeenAt?: number | null;
  lastDecision?: string;
  criticalSince?: number;
}
type CrankState = Record<string, KeyState>;
export const readState = (): CrankState => (fs.existsSync(STATE_FILE) ? (JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) as CrankState) : {});
const writeState = (s: CrankState) => {
  fs.mkdirSync(RUN_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + "\n");
};
/** Exponential backoff for a failing step: 60 s, 120 s ... capped at 15 min. */
export const backoffSecs = (fails: number) => Math.min(60 * 2 ** Math.max(fails - 1, 0), 900);

export interface CrankCtx {
  connection: Connection;
  mint: PublicKey;
  now: number;
  beforeSend: () => void;
  /** OPS_LOG + worker log line for a tx. */
  tx: (what: string, sig: string) => void;
  critical: (key: string, msg: string) => Promise<void>;
  info: (msg: string) => void;
}

async function step(state: CrankState, key: string, now: number, fn: () => Promise<string | null>): Promise<string | null> {
  const s = (state[key] ??= {});
  if (s.nextTryAt && now < s.nextTryAt) return `backoff until ${new Date(s.nextTryAt * 1000).toISOString().slice(11, 16)}Z`;
  try {
    const r = await fn();
    delete s.fails;
    delete s.nextTryAt;
    delete s.lastError;
    return r;
  } catch (e) {
    s.fails = (s.fails ?? 0) + 1;
    s.nextTryAt = now + backoffSecs(s.fails);
    s.lastError = (e as Error).message.slice(0, 200);
    return `error (retry in ${backoffSecs(s.fails)}s): ${s.lastError}`;
  }
}

// ---- 1) demo-user unlocks every call before lock (so a Loss shows the unlocker refund) ----
export async function demoUnlocks(ctx: CrankCtx, groups: RegGroup[]): Promise<string[]> {
  const demo = loadKey("demo-user");
  const p = program(ctx.connection, demo);
  const state = readState();
  const out: string[] = [];
  for (const g of groups)
    for (const c of g.calls) {
      const call = new PublicKey(c.call);
      const acc = await p.account.call.fetchNullable(call);
      if (!acc || ctx.now >= Number(acc.lockTs)) continue;
      const u = unlockPda(call, demo.publicKey);
      if (await ctx.connection.getAccountInfo(u)) continue;
      const r = await step(state, `unlock:${c.call}`, ctx.now, async () => {
        ctx.beforeSend();
        const sig = await p.methods
          .unlock()
          .accountsPartial({ payer: demo.publicKey, beneficiary: demo.publicKey, config: configPda(), desk: acc.desk, call, unlock: u, vault: vaultPda(call), usdcMint: ctx.mint, payerToken: getAssociatedTokenAddressSync(ctx.mint, demo.publicKey) })
          .rpc();
        ctx.tx(`demo-user unlock ${g.kind === "rehearsal" ? "REHEARSAL " : ""}call ${c.call} (${c.deskName}, ${g.label})`, sig);
        return "unlocked";
      });
      out.push(`${c.call.slice(0, 8)} ${r}`);
    }
  writeState(state);
  return out;
}

// ---- 2) resolve each group from two sources ----
export interface ResolutionRecord {
  group: string;
  kind: RegGroup["kind"];
  label: string;
  fixture: RegGroup["fixture"];
  decision: string;
  winningLeg: number | null; // null = cancelled (leg 255)
  /** Every source that answered (URL + sha256 of the raw body), agreeing or not. */
  readings: Pick<Reading, "source" | "url" | "sha256" | "fetchedAt" | "state" | "home" | "away" | "names" | "detail">[];
  /** The two (or three) sources whose verdict decided the resolution. */
  agreed?: Source[];
  /** Sources that failed or had no data at decision time. */
  errors?: SourceError[];
  signatures: string[];
  resolvedAt: string;
  /** Resolver-signed memo tx carrying agreed sources and every response hash, readable by the web app. */
  memo?: string;
  /** Practice rounds: the block the result came from, and the memo text for it. */
  practice?: { slot: number; time: number; hash: string; memo: string };
  memoSignature?: string;
}
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/** After a resolution: publish its sources on chain once (retried on later ticks until it lands). */
async function postResultMemo(ctx: CrankCtx, group: string): Promise<string | null> {
  const f = path.join(RESOLUTIONS_DIR, `${group}.json`);
  if (!fs.existsSync(f)) return null;
  const rec = JSON.parse(fs.readFileSync(f, "utf8")) as ResolutionRecord;
  if (rec.memoSignature || !rec.agreed) return null; // done, or a record from before the 3-source rule
  const resolver = loadKey("resolver");
  const memo = rec.practice?.memo ?? resultMemo(group, rec.winningLeg, rec.agreed, rec.readings);
  ctx.beforeSend();
  const tx = new Transaction().add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: resolver.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(memo) }));
  const sig = await sendAndConfirmTransaction(ctx.connection, tx, [resolver], { commitment: "confirmed" });
  fs.writeFileSync(f, JSON.stringify({ ...rec, memo, memoSignature: sig }, null, 2) + "\n");
  ctx.tx(`resolver result memo ${rec.kind === "rehearsal" ? "REHEARSAL " : ""}${rec.label}: ${rec.practice ? `practice rule, block ${rec.practice.slot}` : `agreed ${rec.agreed.join(" + ")}`}`, sig);
  return "result memo posted";
}

export async function resolveGroups(ctx: CrankCtx, groups: RegGroup[]): Promise<string[]> {
  const pm = PmAmmClient.readOnly(ctx.connection, PM_AMM_PROGRAM_ID, ctx.mint);
  const reader = program(ctx.connection, loadKey("relayer"));
  const treasury = loadKey("treasury").publicKey;
  const state = readState();
  const out: string[] = [];
  // A bad feed is logged once per tick (per source), not once per group.
  const feedErrors = new Map<string, string>();
  for (const g of groups) {
    try {
      const r = await resolveOne(g);
      if (r) out.push(r);
    } catch (e) {
      out.push(`${g.label}: resolve step failed, retry next tick: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  for (const [src, msg] of feedErrors) ctx.info(`WARN result source ${src}: ${msg} (continuing with the other sources)`);
  writeState(state);
  return out;

  async function resolveOne(g: RegGroup): Promise<string | null> {
    const key = `resolve:${g.group}`;
    const s = (state[key] ??= {});
    const gm = (await pm.accounts.groupMarket.fetch(new PublicKey(g.group))) as Any;
    if (gm.resolved) return await postResultMemo(ctx, g.group).catch((e) => `${g.label}: result memo failed, retry next tick: ${(e as Error).message.slice(0, 120)}`);
    const kickoffTs = Math.floor(Date.parse(g.fixture.kickoff) / 1000);
    const endTs = Number(gm.endTs.toString());
    if (ctx.now < kickoffTs + RESULT_EARLIEST_SECS) return null;
    const legs: PublicKey[] = gm.legs.slice(0, gm.legCount);
    // Order on wake: liquidity out and every call revealed (or past its deadline) before resolving.
    if ((await readLiquidity(ctx.connection, ctx.mint, treasury, legs)).some((l) => l.treasuryShares > 0n)) {
      return `${g.label}: waiting for the liquidity withdraw`;
    }
    let unrevealed = 0;
    for (const c of g.calls) {
      const a = await reader.account.call.fetchNullable(new PublicKey(c.call));
      if (a && !a.revealed && ctx.now <= Number(a.revealDeadline)) unrevealed++;
    }
    if (unrevealed) {
      return `${g.label}: waiting for ${unrevealed} reveal(s)`;
    }
    // Results are polled from kickoff + 105 min (so a disagreement or a missing source shows early);
    // the resolve tx itself waits for the market end, the earliest pm-AMM accepts it.
    if (s.nextTryAt && ctx.now < s.nextTryAt) return null; // results: every 5 min
    s.nextTryAt = ctx.now + RESULT_RETRY_SECS;
    let readings: Reading[] = [];
    let errors: Awaited<ReturnType<typeof allReadings>>["errors"] = [];
    let d: Decision;
    let practiceResult: { slot: number; time: number; hash: string } | undefined;
    if (g.kind === "practice") {
      // Practice round: no result sources. Result = first devnet block at/after the market end, mod 3.
      if (ctx.now < endTs + PRACTICE_RESOLVE_DELAY_SECS) return `${g.label}: practice result at ${new Date((endTs + PRACTICE_RESOLVE_DELAY_SECS) * 1000).toISOString().slice(11, 16)}Z`;
      practiceResult = await firstBlockAtOrAfter(ctx.connection, endTs);
      const leg = resultLeg(practiceResult.hash);
      d = { kind: "resolve", leg, reason: `practice rule: block ${practiceResult.slot} (${new Date(practiceResult.time * 1000).toISOString()}) hash ${practiceResult.hash} mod 3 = ${leg}`, agreed: [] };
    } else {
      ({ readings, errors } = await allReadings(g.fixture));
      for (const e of errors) if (e.error !== "league not covered") feedErrors.set(e.source, e.error);
      const fin = (r: Reading) => r.state !== "scheduled" && r.state !== "live" && r.state !== "unknown";
      if (readings.some(fin) && !s.firstFinalSeenAt) s.firstFinalSeenAt = ctx.now;
      d = decide({ readings, firstFinalSeenAt: s.firstFinalSeenAt ?? null, now: ctx.now, kickoffTs });
    }
    s.lastDecision = `${d.kind}: ${d.reason}${errors.length ? ` [${errors.map((e) => `${e.source}: ${e.error}`).join("; ")}]` : ""}`;
    if (d.kind === "wait") {
      return `${g.label}: ${s.lastDecision}`;
    }
    if (d.kind === "critical") {
      s.criticalSince ??= ctx.now;
      await ctx.critical(`resolve:${g.group}`, `${g.kind === "rehearsal" ? "REHEARSAL " : ""}${g.label} (group ${g.group}) NOT resolved: ${s.lastDecision}. Retrying every 5 min.`);
      return `${g.label}: CRITICAL ${d.reason}`;
    }
    if (ctx.now < endTs) {
      s.nextTryAt = Math.min(s.nextTryAt!, endTs); // first resolve attempt right at the end
      return `${g.label}: ${s.lastDecision}; resolve tx after the market end ${new Date(endTs * 1000).toISOString().slice(11, 16)}Z`;
    }
    // resolve or cancel
    const winningLeg = d.kind === "resolve" ? d.leg : null;
    const resolver = loadKey("resolver");
    const sigs: string[] = [];
    ctx.beforeSend();
    // flows.resolveGroup sends header + leg cascade; capture signatures from the connection.
    const client = pmClient(ctx.connection, resolver, ctx.mint) as Any;
    const origSend = client.sendIxs?.bind(client);
    if (origSend)
      client.sendIxs = async (...a: Any[]) => {
        const sig = await origSend(...a);
        sigs.push(String(sig));
        return sig;
      };
    try {
      await client.flows.resolveGroup({ group: new PublicKey(g.group), legMarkets: legs, winningLeg });
    } catch (e) {
      s.lastDecision += ` | resolve tx failed: ${(e as Error).message.slice(0, 160)}`;
      return `${g.label}: resolve tx failed, retry in 5 min`;
    }
    const after = (await pm.accounts.groupMarket.fetch(new PublicKey(g.group))) as Any;
    if (!after.resolved) {
      return `${g.label}: resolve sent but group not resolved on chain; retry`;
    }
    const rec: ResolutionRecord = {
      group: g.group,
      kind: g.kind,
      label: g.label,
      fixture: g.fixture,
      decision: `${d.kind}: ${d.reason}`,
      winningLeg,
      agreed: d.agreed,
      errors,
      readings: readings.map(({ source, url, sha256, fetchedAt, state: st, home, away, names, detail }) => ({ source, url, sha256, fetchedAt, state: st, home, away, names, detail })),
      signatures: sigs,
      resolvedAt: new Date().toISOString(),
      ...(practiceResult && winningLeg !== null ? { practice: { ...practiceResult, memo: resultMemoText(g.group, practiceResult.slot, practiceResult.hash, winningLeg) } } : {}),
    };
    fs.mkdirSync(RESOLUTIONS_DIR, { recursive: true });
    fs.writeFileSync(path.join(RESOLUTIONS_DIR, `${g.group}.json`), JSON.stringify(rec, null, 2) + "\n");
    const srcNote = rec.readings.map((r) => `${r.source} ${r.url} sha256 ${r.sha256.slice(0, 16)}`).join("; ");
    for (const sig of sigs.length ? sigs : ["(signature not captured: see group account)"]) ctx.tx(`resolver ${winningLeg === null ? "CANCELS (leg 255)" : `resolves leg ${winningLeg}`} ${g.kind === "rehearsal" ? "REHEARSAL " : ""}${g.label}: ${d.reason}; sources ${srcNote}`, sig);
    delete state[key];
    const memoNote = await postResultMemo(ctx, g.group).catch((e) => `result memo failed (${(e as Error).message.slice(0, 80)}), retry next tick`);
    return `${g.label}: resolved ${winningLeg ?? "cancelled"}; ${memoNote}`;
  }
}

// ---- 3) observe -> settle -> claims -> close, per call ----
export async function settleCalls(ctx: CrankCtx, groups: RegGroup[]): Promise<string[]> {
  const relayer = loadKey("relayer");
  const p = program(ctx.connection, relayer);
  const cfg = await p.account.config.fetch(configPda());
  const delay = Number(cfg.settlementDelaySecs);
  const pm = PmAmmClient.readOnly(ctx.connection, PM_AMM_PROGRAM_ID, ctx.mint);
  const demo = loadKey("demo-user").publicKey;
  const state = readState();
  const out: string[] = [];
  for (const g of groups) {
    const group = new PublicKey(g.group);
    let gm: Any = null;
    for (const c of g.calls) {
      const call = new PublicKey(c.call);
      const r = await step(state, `settle:${c.call}`, ctx.now, async () => {
        const a = await p.account.call.fetchNullable(call);
        if (!a) {
          // Call closed: return the rent of the backup and of the web view copy.
          const done: string[] = [];
          for (const [what, acct] of [["backup", backupPda(call)], ["web view copy", viewPda(call)]] as const) {
            if (!(await ctx.connection.getAccountInfo(acct))) continue;
            ctx.beforeSend();
            const kp = loadKey(c.deskKey);
            const sig = await program(ctx.connection, kp).methods.closeBackup().accountsPartial({ authority: kp.publicKey, backup: acct, call }).rpc();
            ctx.tx(`close ${what} ${acct.toBase58()} of call ${c.call} (rent back to ${c.deskName})`, sig);
            done.push(`${what} closed`);
          }
          return done.length ? done.join(", ") : null;
        }
        const desk = a.desk as PublicKey;
        const tag = `${g.kind === "rehearsal" ? "REHEARSAL " : g.kind === "practice" ? "PRACTICE " : ""}${c.deskName} ${g.label}`;
        if (Number(a.resolutionSeenTs) === 0) {
          gm ??= await pm.accounts.groupMarket.fetch(group);
          if (!gm.resolved) return null;
          ctx.beforeSend();
          const sig = await p.methods.observeResolution().accountsPartial({ config: configPda(), call, marketGroup: group }).rpc();
          ctx.tx(`observe_resolution ${tag}`, sig);
          return "observed";
        }
        if (resultOf(a) === "none") {
          const ready = Number(a.resolutionSeenTs) + delay;
          if (ctx.now < ready) return `settle at ${new Date(ready * 1000).toISOString().slice(11, 16)}Z`;
          if (!a.revealed && ctx.now <= Number(a.revealDeadline)) return "waiting for reveal";
          ctx.beforeSend();
          const sig = await p.methods.settle().accountsPartial({ config: configPda(), desk, call, vault: vaultPda(call), insuranceVault: cfg.insuranceVault, usdcMint: ctx.mint }).rpc();
          const after = await p.account.call.fetch(call);
          ctx.tx(`settle ${tag}: ${resultOf(after)}`, sig);
          return `settled ${resultOf(after)}`;
        }
        const res = resultOf(a);
        // The permanent CallRecord gets the outcome before anything can close the Call.
        const rec = await p.account.callRecord.fetchNullable(recordPda(call));
        if (rec && !rec.finalized) {
          ctx.beforeSend();
          const sig = await p.methods.finalizeRecord().accountsPartial({ call, record: recordPda(call) }).rpc();
          ctx.tx(`finalize_record ${tag} (${res})`, sig);
          return "record finalized";
        }
        const deskAcc = await p.account.desk.fetch(desk);
        const authority = deskAcc.authority as PublicKey;
        if ((res === "win" || res === "void") && !a.deskClaimed) {
          ctx.beforeSend();
          const sig = await p.methods
            .claimDesk()
            .accountsPartial({ desk, call, vault: vaultPda(call), usdcMint: ctx.mint, destination: getAssociatedTokenAddressSync(ctx.mint, authority) })
            .preInstructions([createAssociatedTokenAccountIdempotentInstruction(relayer.publicKey, getAssociatedTokenAddressSync(ctx.mint, authority), authority, ctx.mint)])
            .rpc();
          ctx.tx(`claim_desk ${tag} (${res})`, sig);
          return "desk claimed";
        }
        if (Number(a.claimsDone) < Number(a.unlockCount)) {
          const unlocks = await p.account.unlock.all([{ memcmp: { offset: 8, bytes: call.toBase58() } }]);
          const settledFor = ctx.now - Math.max(Number(a.resolutionSeenTs) + delay, 0);
          for (const u of unlocks) {
            const b = u.account.beneficiary as PublicKey;
            if (!b.equals(demo) && settledFor < TESTER_CLAIM_GRACE_SECS) continue; // testers claim themselves first
            ctx.beforeSend();
            const dest = getAssociatedTokenAddressSync(ctx.mint, b);
            const sig = await p.methods
              .claimUnlocker()
              .accountsPartial({ config: configPda(), call, unlock: u.publicKey, rentReceiver: u.account.payer, vault: vaultPda(call), usdcMint: ctx.mint, destination: dest })
              .preInstructions([createAssociatedTokenAccountIdempotentInstruction(relayer.publicKey, dest, b, ctx.mint)])
              .rpc();
            ctx.tx(`claim_unlocker ${tag} for ${b.equals(demo) ? "demo-user" : b.toBase58()} (${res})`, sig);
            return "unlocker claimed";
          }
          return `waiting for ${Number(a.unlockCount) - Number(a.claimsDone)} tester claim(s)`;
        }
        ctx.beforeSend();
        const sig = await p.methods.closeCall().accountsPartial({ desk, deskAuthority: authority, call, vault: vaultPda(call) }).rpc();
        ctx.tx(`close_call ${tag} (${res})`, sig);
        return "closed";
      });
      if (r) out.push(`${c.deskName} ${c.call.slice(0, 8)}: ${r}`);
    }
  }
  writeState(state);
  return out;
}

export const sha256Hex = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export { deskPda };
