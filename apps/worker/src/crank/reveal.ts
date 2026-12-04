// Reveal crank: the treasury withdraws all of its liquidity at kickoff + 15 min (pm-AMM has no
// pause), and the desk reveals right after, only once the chain shows the treasury holds no LP
// shares on any leg. Revealing earlier would leak the pick while our liquidity still trades.
// Target: reveal at kickoff + 15-20 min; the on-chain deadline (lock + 24 h) is the backstop.
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { computeCommitment, deskPda, type Outcome } from "../../../../packages/sdk/src/index.ts";
import { PM_AMM_PROGRAM_ID } from "../../../../packages/sdk/src/pmAmm.ts";
import { readLiquidity, withdrawAllLiquidity } from "../../../../packages/sdk/src/pmAmmOps.ts";
import { secretFor } from "../reveal/restore.ts";

export const REVEAL_TIMING = {
  /** Treasury pulls all liquidity at kickoff + 15 min; the reveal follows once that is confirmed. */
  withdrawAfterLockSecs: 15 * 60,
  /** Watchdog: an unrevealed call this close to its reveal deadline is CRITICAL. */
  watchdogBeforeDeadlineSecs: 2 * 3600,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const program = (connection: Connection, kp: Keypair): any => new Program(idl as never, new AnchorProvider(connection, new Wallet(kp), { commitment: "confirmed" }));

export async function groupLegs(connection: Connection, mint: PublicKey, group: PublicKey): Promise<PublicKey[]> {
  const g = (await PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, mint).accounts.groupMarket.fetch(group)) as unknown as { legs: PublicKey[]; legCount: number };
  return g.legs.slice(0, g.legCount);
}

export type RevealStep = { status: "not-due" | "already-revealed" | "revealed" | "blocked"; detail: string; signatures: string[] };

export async function withdrawThenReveal(opts: { connection: Connection; mint: PublicKey; treasury: Keypair; desk: Keypair; call: PublicKey; now?: number; log: (what: string, sig: string) => void; beforeSend?: () => void }): Promise<RevealStep> {
  const { connection, mint, treasury, desk, call } = opts;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const p = program(connection, desk);
  const c = await p.account.call.fetch(call);
  const sigs: string[] = [];
  if (c.revealed) return { status: "already-revealed", detail: "", signatures: sigs };
  const lock = Number(c.lockTs);
  if (now < lock + REVEAL_TIMING.withdrawAfterLockSecs) return { status: "not-due", detail: `withdraw + reveal at ${new Date((lock + REVEAL_TIMING.withdrawAfterLockSecs) * 1000).toISOString()}`, signatures: sigs };
  if (now > Number(c.revealDeadline)) return { status: "blocked", detail: "reveal deadline passed", signatures: sigs };

  // 1) Liquidity out, confirmed by reading the LP positions back (not by the tx result).
  const legs = await groupLegs(connection, mint, c.marketGroup);
  if ((await readLiquidity(connection, mint, treasury.publicKey, legs)).some((l) => l.treasuryShares > 0n)) {
    opts.beforeSend?.();
    for (const s of await withdrawAllLiquidity({ connection, treasury, collateralMint: mint, legs })) {
      sigs.push(s);
      opts.log(`withdraw treasury liquidity (kickoff + 15 min) on group ${c.marketGroup.toBase58()}`, s);
    }
  }
  const after = await readLiquidity(connection, mint, treasury.publicKey, legs);
  if (after.some((l) => l.treasuryShares > 0n)) return { status: "blocked", detail: "treasury LP shares still on chain after withdraw; not revealing", signatures: sigs };

  // 2) Secret: local, else restored (and verified) from the on-chain backup or the JSON copy.
  const s = await secretFor(connection, call);
  if (!s) return { status: "blocked", detail: "CRITICAL: no local secret and no usable backup", signatures: sigs };
  const sp = s.payload;
  const want = computeCommitment(call, sp.outcome as Outcome, Buffer.from(sp.salt, "hex"), Buffer.from(sp.reasoningSha256, "hex"));
  if (!Buffer.from(want).equals(Buffer.from(c.commitment))) return { status: "blocked", detail: "CRITICAL: secret does not match the commitment", signatures: sigs };

  // 3) Reveal.
  opts.beforeSend?.();
  const sig = await p.methods
    .reveal(sp.outcome, Array.from(Buffer.from(sp.salt, "hex")), Array.from(Buffer.from(sp.reasoningSha256, "hex")))
    .accountsPartial({ authority: desk.publicKey, desk: deskPda(desk.publicKey), call })
    .rpc();
  sigs.push(sig);
  opts.log(`reveal call ${call.toBase58()} after liquidity withdraw${s.restoredFrom ? ` (secret restored from ${s.restoredFrom} backup)` : ""}`, sig);
  return { status: "revealed", detail: s.restoredFrom ? `secret restored from ${s.restoredFrom}` : "", signatures: sigs };
}

// ---- watchdog ----
export interface WatchdogHit {
  call: string;
  desk: string;
  revealDeadline: string;
  minutesLeft: number;
}

export interface CallView {
  call: string;
  desk: string;
  revealed: boolean;
  settled: boolean;
  revealDeadline: number;
}
/** Unrevealed, unsettled calls within 2 h of (or past) their reveal deadline. */
export function watchdogHits(calls: CallView[], now: number): WatchdogHit[] {
  return calls
    .filter((c) => !c.revealed && !c.settled && now >= c.revealDeadline - REVEAL_TIMING.watchdogBeforeDeadlineSecs)
    .map((c) => ({ call: c.call, desk: c.desk, revealDeadline: new Date(c.revealDeadline * 1000).toISOString(), minutesLeft: Math.round((c.revealDeadline - now) / 60) }));
}
export async function watchdog(connection: Connection, now = Math.floor(Date.now() / 1000)): Promise<WatchdogHit[]> {
  const all = await program(connection, Keypair.generate()).account.call.all();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const views: CallView[] = all.map((a: any) => ({ call: a.publicKey.toBase58(), desk: a.account.desk.toBase58(), revealed: a.account.revealed, settled: Object.keys(a.account.result)[0] !== "none", revealDeadline: Number(a.account.revealDeadline) }));
  return watchdogHits(views, now);
}

const START = "<!-- WATCHDOG:START (rewritten by the worker every tick) -->";
const END = "<!-- WATCHDOG:END -->";
/** Rewrites the watchdog block at the top of research/STATUS.md on every tick. */
export function writeWatchdog(statusFile: string, hits: WatchdogHit[], at = new Date(), extra: string[] = []): void {
  const lines = [
    ...extra.map((e) => `- **CRITICAL** ${e}`),
    ...hits.map((h) => `- **CRITICAL** call ${h.call} (desk ${h.desk}) is NOT revealed; reveal deadline ${h.revealDeadline} (${h.minutesLeft >= 0 ? `${h.minutesLeft} min left` : `${-h.minutesLeft} min ago`}). Restore: \`tsx scripts/restore-reveals.ts --call ${h.call}\`, then the crank reveals.`),
  ];
  if (!lines.length) lines.push(`- Watchdog OK: no unrevealed call within 2 h of its reveal deadline; worker heartbeat fresh.`);
  const block = `${START}\n## Reveal watchdog (tick ${at.toISOString().slice(0, 16)}Z)\n${lines.join("\n")}\n${END}`;
  const s = fs.existsSync(statusFile) ? fs.readFileSync(statusFile, "utf8") : "";
  const i = s.indexOf(START);
  const j = s.indexOf(END);
  let out: string;
  if (i >= 0 && j > i) out = s.slice(0, i) + block + s.slice(j + END.length);
  else {
    const nl = s.indexOf("\n\n"); // after the title/updated lines
    out = nl >= 0 ? `${s.slice(0, nl)}\n\n${block}${s.slice(nl)}` : `${block}\n${s}`;
  }
  fs.writeFileSync(path.resolve(statusFile), out);
}
