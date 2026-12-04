// research/HEARTBEAT.json: last tick time, lease holder, job results and the next 3 deadlines
// (withdraw = lock + 15 min, reveal deadline, settle time) across all open calls.
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { configPda } from "../../../../packages/sdk/src/pda.ts";
import { PM_AMM_PROGRAM_ID } from "../../../../packages/sdk/src/pmAmm.ts";
import { REVEAL_TIMING } from "../crank/reveal.ts";

export const HEARTBEAT = path.resolve(import.meta.dirname, "../../../../research/HEARTBEAT.json");
export const STALE_MS = 10 * 60_000;

export interface Deadline {
  kind: "withdraw" | "reveal-deadline" | "settle";
  at: string;
  call: string;
  note?: string;
}
export interface Heartbeat {
  last_tick_at: string;
  tick: number;
  holder: string;
  jobs: Record<string, string>;
  next_deadlines: Deadline[];
}

export function readHeartbeat(): Heartbeat | null {
  try {
    return JSON.parse(fs.readFileSync(HEARTBEAT, "utf8")) as Heartbeat;
  } catch {
    return null;
  }
}
export function writeHeartbeat(h: Heartbeat): void {
  const tmp = `${HEARTBEAT}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(h, null, 2) + "\n");
  fs.renameSync(tmp, HEARTBEAT);
}

export async function nextDeadlines(connection: Connection, mint: PublicKey, n = 3, now = Math.floor(Date.now() / 1000)): Promise<Deadline[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p: any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
  const cfg = await p.account.config.fetch(configPda());
  const delay = Number(cfg.settlementDelaySecs);
  const calls = (await p.account.call.all()).filter((c: any) => Object.keys(c.account.result)[0] === "none"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, mint);
  const ends = new Map<string, number>();
  const out: (Deadline & { t: number })[] = [];
  for (const c of calls) {
    const call = c.publicKey.toBase58();
    const a = c.account;
    if (!a.revealed) {
      out.push({ kind: "withdraw", t: Number(a.lockTs) + REVEAL_TIMING.withdrawAfterLockSecs, at: "", call, note: "treasury withdraw, then reveal" });
      out.push({ kind: "reveal-deadline", t: Number(a.revealDeadline), at: "", call });
    }
    if (Number(a.resolutionSeenTs) > 0) out.push({ kind: "settle", t: Number(a.resolutionSeenTs) + delay, at: "", call, note: "resolution observed" });
    else {
      const g = a.marketGroup.toBase58();
      if (!ends.has(g)) ends.set(g, Number(((await pm.accounts.groupMarket.fetch(a.marketGroup)) as unknown as { endTs: { toString(): string } }).endTs.toString()));
      out.push({ kind: "settle", t: ends.get(g)! + delay, at: "", call, note: "earliest: market end + settlement delay, after resolution" });
    }
  }
  return out
    .filter((d) => d.t >= now)
    .sort((a, b) => a.t - b.t)
    .slice(0, n)
    .map(({ t, ...d }) => ({ ...d, at: new Date(t * 1000).toISOString() }));
}
