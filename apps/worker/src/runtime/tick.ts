// One worker tick. Every job is idempotent (re-reads chain state before acting) and isolated:
// an exception in one job is logged and the tick moves on. Transactions are sent only while the
// lease is held (assertHeld before every send).
import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Program, Wallet } from "@anchor-lang/core";
import { Keypair, PublicKey, type Connection } from "@solana/web3.js";
import idl from "../../../../packages/sdk/idl/precall.json" with { type: "json" };
import { deskPda } from "../../../../packages/sdk/src/pda.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import { watchdog, withdrawThenReveal, writeWatchdog, type WatchdogHit } from "../crank/reveal.ts";
import { DESK_GATES } from "../council/gates.config.ts";
import { sweep } from "../jobs/sweep.ts";
import { publishJob } from "../jobs/publish.ts";
import { alert } from "./alerts.ts";
import { nextDeadlines, readHeartbeat, STALE_MS, writeHeartbeat } from "./heartbeat.ts";
import { RUN_DIR, type Lease } from "./lease.ts";
import { log } from "./log.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const STATUS = path.join(ROOT, "research/STATUS.md");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const SWEEP_STATE = path.join(RUN_DIR, "sweep-last.json");
const SWEEP_EVERY_MS = 60 * 60_000;

export async function runTick(opts: { connection: Connection; lease: Lease; tick: number; mint: PublicKey }): Promise<Record<string, string>> {
  const { connection, lease, mint } = opts;
  const jobs: Record<string, string> = {};
  const job = async (name: string, fn: () => Promise<string>) => {
    const t0 = Date.now();
    try {
      jobs[name] = `ok ${await fn()}`.trim();
    } catch (e) {
      jobs[name] = `error ${(e as Error).message.slice(0, 200)}`;
      log("ERROR", `job ${name}: ${(e as Error).stack?.split("\n").slice(0, 3).join(" | ") ?? e}`);
    }
    const ms = Date.now() - t0;
    log(ms > 120_000 ? "WARN" : "INFO", `tick ${opts.tick} job ${name}: ${jobs[name]} (${ms} ms${ms > 120_000 ? ", slow" : ""})`);
  };

  // 1) Heartbeat gap: the previous tick (any instance) is older than 10 min.
  const extra: string[] = [];
  await job("heartbeat-gap", async () => {
    const prev = readHeartbeat();
    if (!prev) return "first heartbeat";
    const age = Date.now() - Date.parse(prev.last_tick_at);
    if (age <= STALE_MS) return `previous tick ${Math.round(age / 1000)}s ago`;
    const msg = `worker heartbeat was ${Math.round(age / 60_000)} min old at ${new Date().toISOString()} (gap in ticks; worker was down or asleep)`;
    extra.push(msg);
    log("CRITICAL", msg);
    return `STALE ${Math.round(age / 60_000)} min, alert ${await alert("heartbeat-gap", msg)}`;
  });

  // 2) Reveal watchdog -> STATUS.md (every tick) + Telegram.
  let hits: WatchdogHit[] = [];
  await job("watchdog", async () => {
    hits = await watchdog(connection);
    writeWatchdog(STATUS, hits, new Date(), extra);
    for (const h of hits) {
      log("CRITICAL", `unrevealed call ${h.call}: reveal deadline ${h.revealDeadline} (${h.minutesLeft} min)`);
      await alert(`unrevealed:${h.call}`, `CRITICAL call ${h.call} not revealed, deadline ${h.revealDeadline} (${h.minutesLeft} min)`);
    }
    return hits.length ? `${hits.length} CRITICAL` : "no call near its reveal deadline";
  });

  // 3) Withdraw at kickoff + 15 min, then reveal (real desks; test desks have their own scripts).
  await job("reveal-crank", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reader: any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
    const out: string[] = [];
    for (const d of Object.values(DESK_GATES)) {
      const kp = loadKey(d.key);
      const calls = await reader.account.call.all([{ memcmp: { offset: 8, bytes: deskPda(kp.publicKey).toBase58() } }]);
      for (const c of calls) {
        if (c.account.revealed || Object.keys(c.account.result)[0] !== "none") continue;
        const r = await withdrawThenReveal({
          connection,
          mint,
          treasury: loadKey("treasury"),
          desk: kp,
          call: c.publicKey,
          beforeSend: () => lease.assertHeld(),
          log: (what, sig) => {
            fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | worker: ${what} | reveal crank | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
            log("INFO", `${what}: ${sig}`);
          },
        });
        out.push(`${d.name} ${c.publicKey.toBase58().slice(0, 8)}: ${r.status}`);
      }
    }
    return out.length ? out.join("; ") : "no open calls";
  });

  // 4) Hourly faucet sweep into the treasury (project wallets only, logged in OPS_LOG).
  await job("faucet-sweep", async () => {
    const last = fs.existsSync(SWEEP_STATE) ? (JSON.parse(fs.readFileSync(SWEEP_STATE, "utf8")) as { at: string }).at : null;
    if (last && Date.now() - Date.parse(last) < SWEEP_EVERY_MS) return `next after ${new Date(Date.parse(last) + SWEEP_EVERY_MS).toISOString()}`;
    fs.writeFileSync(SWEEP_STATE, JSON.stringify({ at: new Date().toISOString() })); // before sending: a crash must not re-sweep every tick
    const r = await sweep({ connection, mint, faucetUrl: process.env.PM_AMM_FAUCET_URL!, beforeSend: () => lease.assertHeld(), say: (s) => log("INFO", `sweep: ${s}`) });
    return `claimed ${r.claimed} mUSDC, swept ${r.swept} mUSDC, treasury ${r.treasury} mUSDC`;
  });

  // 5) Publish windows: launch the council run (separate process, "markets" lease) once per window.
  await job("publish-window", async () => {
    const r = publishJob({ beforeLaunch: () => lease.assertHeld() });
    if (r.includes("CRITICAL")) {
      log("CRITICAL", r);
      await alert("publish-window", r);
    }
    return r;
  });

  // 6) Heartbeat with the next 3 deadlines.
  await job("heartbeat", async () => {
    const next = await nextDeadlines(connection, mint);
    writeHeartbeat({ last_tick_at: new Date().toISOString(), tick: opts.tick, holder: lease.holder, jobs, next_deadlines: next });
    return `next: ${next.map((d) => `${d.kind} ${d.at.slice(11, 16)}Z`).join(", ") || "none"}`;
  });
  return jobs;
}
