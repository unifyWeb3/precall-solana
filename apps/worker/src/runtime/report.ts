// STATUS.md blocks the worker rewrites every tick:
//   CALLS  every call in the run records: match, desk, status, next action, time due, plus how
//          many real calls will be settled by end of Dec 6 and Dec 7 UTC.
//   GAPS   every gap between ticks longer than 5 min (laptop asleep, worker down) and what fell
//          due inside it; entries are kept, newest first.
import fs from "node:fs";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { configPda, unlockPda } from "../../../../packages/sdk/src/pda.ts";
import { PM_AMM_PROGRAM_ID } from "../../../../packages/sdk/src/pmAmm.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import { REVEAL_TIMING } from "../crank/reveal.ts";
import { readState } from "../crank/settle.ts";
import { parseWindows } from "../jobs/publish.ts";
import { RESULT_EARLIEST_SECS } from "../results/sources.ts";
import type { RegGroup } from "../results/registry.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const iso = (t: number) => `${new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ")}Z`;
/** A resolve normally lands within 5 min of the market end (result retry) and settle 10 min later. */
const RESOLVE_SLACK_SECS = 5 * 60;

export interface CallRow {
  kind: RegGroup["kind"];
  match: string;
  kickoff: string;
  desk: string;
  call: string;
  status: string;
  next: string;
  dueTs: number | null; // null = nothing left
  /** Settled (true) or expected settle time. */
  settledAt: number | "done" | null;
}

export async function callRows(connection: Connection, mint: PublicKey, groups: RegGroup[], now: number): Promise<CallRow[]> {
  const p: Any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
  const cfg = await p.account.config.fetch(configPda());
  const delay = Number(cfg.settlementDelaySecs);
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, mint);
  const demo = loadKey("demo-user").publicKey;
  const st = readState();
  const rows: CallRow[] = [];
  for (const g of groups) {
    const gm: Any = await pm.accounts.groupMarket.fetchNullable(new PublicKey(g.group));
    const endTs = gm ? Number(gm.endTs.toString()) : 0;
    const kick = Math.floor(Date.parse(g.fixture.kickoff) / 1000);
    const resolveAt = Math.max(endTs, kick + RESULT_EARLIEST_SECS);
    const rs = st[`resolve:${g.group}`];
    for (const c of g.calls) {
      const a: Any = await p.account.call.fetchNullable(new PublicKey(c.call));
      const base = { kind: g.kind, match: g.label, kickoff: g.fixture.kickoff, desk: c.deskName, call: c.call };
      if (!a) {
        rows.push({ ...base, status: "closed", next: "-", dueTs: null, settledAt: "done" });
        continue;
      }
      const lock = Number(a.lockTs);
      const res = Object.keys(a.result)[0];
      const seen = Number(a.resolutionSeenTs);
      const expSettle = seen ? seen + delay : resolveAt + RESOLVE_SLACK_SECS + delay;
      let status: string;
      let next: string;
      let due: number | null;
      if (res !== "none") {
        status = `settled ${res}`;
        const owed = (res === "win" || res === "void") && !a.deskClaimed;
        next = owed ? "claim_desk" : Number(a.claimsDone) < Number(a.unlockCount) ? `unlocker claims (${Number(a.claimsDone)}/${Number(a.unlockCount)})` : "close_call";
        due = now;
      } else if (seen) {
        status = "resolution observed";
        next = "settle";
        due = seen + delay;
      } else if (gm?.resolved) {
        status = `resolved (leg ${gm.winningLeg})`;
        next = "observe_resolution";
        due = now;
      } else if (a.revealed) {
        status = "revealed";
        next = rs?.lastDecision?.startsWith("critical") ? `RESOLVE BLOCKED: ${rs.lastDecision}` : "resolve (2 sources)";
        due = resolveAt;
      } else if (now < lock) {
        const unlocked = Boolean(await connection.getAccountInfo(unlockPda(new PublicKey(c.call), demo)));
        status = `open, ${Number(a.unlockCount)} unlock(s)`;
        next = unlocked ? "lock at kickoff" : "demo-user unlock";
        due = unlocked ? lock : now;
      } else {
        status = "locked";
        next = "withdraw liquidity, then reveal";
        due = lock + REVEAL_TIMING.withdrawAfterLockSecs;
      }
      rows.push({ ...base, status, next, dueTs: due, settledAt: res !== "none" ? "done" : expSettle });
    }
  }
  return rows.sort((x, y) => x.kickoff.localeCompare(y.kickoff));
}

const CALLS_START = "<!-- CALLS:START (rewritten by the worker every tick) -->";
const CALLS_END = "<!-- CALLS:END -->";
const GAPS_START = "<!-- GAPS:START (worker appends every gap > 5 min) -->";
const GAPS_END = "<!-- GAPS:END -->";

function replaceBlock(file: string, start: string, end: string, body: string, after?: string) {
  const s = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const block = `${start}\n${body}\n${end}`;
  const i = s.indexOf(start);
  const j = s.indexOf(end);
  let out: string;
  if (i >= 0 && j > i) out = s.slice(0, i) + block + s.slice(j + end.length);
  else if (after && s.includes(after)) {
    const k = s.indexOf(after) + after.length;
    out = `${s.slice(0, k)}\n\n${block}${s.slice(k)}`;
  } else out = `${s.trimEnd()}\n\n${block}\n`;
  fs.writeFileSync(file, out);
}

export function writeCallsTable(file: string, rows: CallRow[], now: number): void {
  const real = rows.filter((r) => r.kind === "real");
  const reh = rows.filter((r) => r.kind === "rehearsal");
  const by = (cut: number) => real.filter((r) => r.settledAt === "done" || (typeof r.settledAt === "number" && r.settledAt <= cut)).length;
  const dec6 = Date.parse("2026-12-07T00:00:00Z") / 1000;
  const dec7 = Date.parse("2026-12-08T00:00:00Z") / 1000;
  const table = (rs: CallRow[]) =>
    rs.length
      ? ["| Match | Kickoff (UTC) | Desk | Status | Next action | Due (UTC) | Call |", "|---|---|---|---|---|---|---|", ...rs.map((r) => `| ${r.match} | ${r.kickoff.slice(5, 16).replace("T", " ")} | ${r.desk} | ${r.status} | ${r.next} | ${r.dueTs === null ? "-" : r.dueTs <= now ? "now" : iso(r.dueTs)} | \`${r.call.slice(0, 8)}…\` |`)].join("\n")
      : "_none_";
  const body = [
    `## Calls (tick ${new Date(now * 1000).toISOString().slice(0, 16)}Z)`,
    `Real calls: ${real.length}. Settled by end of Dec 6 UTC: ${by(dec6)} (expected); by end of Dec 7 UTC: ${by(dec7)} (expected). Expected = market end (kickoff + 2h30) + 5 min result check + 10 min settlement delay, if both result sources agree.`,
    "",
    table(real),
    "",
    "REHEARSAL markets (past matches, test desks; never live calls):",
    "",
    table(reh),
  ].join("\n");
  replaceBlock(file, CALLS_START, CALLS_END, body, "<!-- WATCHDOG:END -->");
}

/** What fell due between the previous tick and now (the gap), from chain + run records. */
export async function delayedInGap(connection: Connection, mint: PublicKey, groups: RegGroup[], from: number, to: number): Promise<string[]> {
  const p: Any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
  const cfg = await p.account.config.fetch(configPda());
  const delay = Number(cfg.settlementDelaySecs);
  const pm = PmAmmClient.readOnly(connection, PM_AMM_PROGRAM_ID, mint);
  const inGap = (t: number) => t > from && t <= to;
  const out: string[] = [];
  const label = new Map(groups.flatMap((g) => g.calls.map((c) => [c.call, `${g.kind === "rehearsal" ? "REHEARSAL " : ""}${c.deskName} ${g.label}`] as const)));
  for (const c of await p.account.call.all()) {
    const a = c.account;
    const name = label.get(c.publicKey.toBase58()) ?? c.publicKey.toBase58().slice(0, 8);
    const w = Number(a.lockTs) + REVEAL_TIMING.withdrawAfterLockSecs;
    if (inGap(Number(a.lockTs))) out.push(`lock / last demo-user unlock chance ${name} (${iso(Number(a.lockTs))})`);
    if (inGap(w)) out.push(`withdraw + reveal ${name} (due ${iso(w)})`);
    if (Number(a.resolutionSeenTs) && inGap(Number(a.resolutionSeenTs) + delay)) out.push(`settle ${name} (due ${iso(Number(a.resolutionSeenTs) + delay)})`);
  }
  for (const g of groups) {
    const gm: Any = await pm.accounts.groupMarket.fetchNullable(new PublicKey(g.group));
    if (!gm || gm.resolved) continue;
    const t = Math.max(Number(gm.endTs.toString()), Math.floor(Date.parse(g.fixture.kickoff) / 1000) + RESULT_EARLIEST_SECS);
    if (inGap(t)) out.push(`resolve ${g.kind === "rehearsal" ? "REHEARSAL " : ""}${g.label} (due ${iso(t)})`);
  }
  for (const w of parseWindows()) if (inGap(Math.floor(w.start / 1000))) out.push(`publish window ${w.key} start`);
  return out;
}

export function recordGap(file: string, from: number, to: number, delayed: string[]): void {
  const s = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const i = s.indexOf(GAPS_START);
  const j = s.indexOf(GAPS_END);
  const prev = i >= 0 && j > i ? s.slice(i + GAPS_START.length, j).split("\n").filter((l) => l.startsWith("- ")) : [];
  const line = `- ${iso(from)} -> ${iso(to)}: ${Math.round((to - from) / 60)} min without a tick. Delayed: ${delayed.length ? delayed.join("; ") : "nothing was due"}.`;
  replaceBlock(file, GAPS_START, GAPS_END, ["## Worker gaps (> 5 min between ticks)", line, ...prev].slice(0, 41).join("\n"), "<!-- CALLS:END -->");
}
