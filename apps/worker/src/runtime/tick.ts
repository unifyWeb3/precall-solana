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
import { demoUnlocks, resolveGroups, settleCalls, type CrankCtx } from "../crank/settle.ts";
import { overdueWithdrawals, withdrawGroup } from "../crank/withdraw.ts";
import { publicHeartbeat } from "./publicHeartbeat.ts";
import { practiceJob, practiceRoundGroupSet } from "../practice/job.ts";
import { backfillViews, topUpDesks, topUpWebFaucet, topUpWebFaucetUsdc } from "../crank/view.ts";
import { loadRegistry } from "../results/registry.ts";
import type { KeyName } from "../../../../scripts/keys.ts";
import { publishJob } from "../jobs/publish.ts";
import { alert } from "./alerts.ts";
import { nextDeadlines, readHeartbeat, STALE_MS, writeHeartbeat } from "./heartbeat.ts";
import { RUN_DIR, type Lease } from "./lease.ts";
import { log } from "./log.ts";
import { callRows, delayedInGap, recordGap, writeCallsTable } from "./report.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const STATUS = path.join(ROOT, "research/STATUS.md");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const SWEEP_STATE = path.join(RUN_DIR, "sweep-last.json");
const SWEEP_EVERY_MS = 60 * 60_000;
/** Gaps longer than this go into STATUS.md with what they delayed. */
const GAP_LOG_MS = 5 * 60_000;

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

  const registry = loadRegistry();
  const groups = [...registry.values()];

  // 1) Heartbeat gap: > 5 min since the previous tick is logged in STATUS.md with what fell due
  // inside it; > 10 min is also CRITICAL + Telegram. The jobs below then catch up in order.
  const extra: string[] = [];
  await job("heartbeat-gap", async () => {
    const prev = readHeartbeat();
    if (!prev) return "first heartbeat";
    const age = Date.now() - Date.parse(prev.last_tick_at);
    if (age > GAP_LOG_MS) {
      const from = Math.floor(Date.parse(prev.last_tick_at) / 1000);
      const to = Math.floor(Date.now() / 1000);
      // Right after a wake the network is often not back yet: retry the listing for up to ~45 s.
      let delayed: string[] = [];
      for (const waitMs of [0, 5_000, 15_000, 25_000]) {
        if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
        try {
          delayed = await delayedInGap(connection, mint, groups, from, to);
          break;
        } catch (e) {
          delayed = [`(could not list: ${(e as Error).message.slice(0, 80)})`];
        }
      }
      recordGap(STATUS, from, to, delayed);
      log("WARN", `gap of ${Math.round(age / 60_000)} min since the previous tick; delayed: ${delayed.join("; ") || "nothing"}`);
    }
    if (age <= STALE_MS) return `previous tick ${Math.round(age / 1000)}s ago`;
    const msg = `worker heartbeat was ${Math.round(age / 60_000)} min old at ${new Date().toISOString()} (gap in ticks; worker was down or asleep)`;
    extra.push(msg);
    log("CRITICAL", msg);
    return `STALE ${Math.round(age / 60_000)} min, alert ${await alert("heartbeat-gap", msg)}`;
  });

  // Order after any gap (user rule, 2026-12-05): liquidity out first, then reveals, then
  // resolution and settlement. Each step re-reads the chain, so a late tick just catches up.
  const opsTx = (what: string, sig: string, why: string) => {
    fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | worker: ${what} | ${why} | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
    log("INFO", `${what}: ${sig}`);
  };
  const ctx = (why: string): CrankCtx => ({
    connection,
    mint,
    now: Math.floor(Date.now() / 1000),
    beforeSend: () => lease.assertHeld(),
    tx: (w, sig) => opsTx(w, sig, why),
    critical: async (key, msg) => {
      extra.push(msg);
      log("CRITICAL", msg);
      await alert(key, `CRITICAL ${msg}`);
    },
    info: (m) => log("INFO", m),
  });

  // 3) Withdraw: every market past kickoff + 15 min where the treasury still has LP shares.
  await job("withdraw", async () => {
    const lockOf = new Map<string, number>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reader: any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
    for (const c of await reader.account.call.all()) {
      const g = c.account.marketGroup.toBase58();
      lockOf.set(g, Math.min(lockOf.get(g) ?? Infinity, Number(c.account.lockTs)));
    }
    const kickOf = (g: string) => (registry.get(g) ? Math.floor(Date.parse(registry.get(g)!.fixture.kickoff) / 1000) : undefined);
    const practiceRounds = practiceRoundGroupSet(); // closed by the practice job, after real work
    const due = (await overdueWithdrawals({ connection, mint, treasury: loadKey("treasury").publicKey, lockOf: (g) => lockOf.get(g), kickoffOf: kickOf })).filter((d) => !practiceRounds.has(d.group.toBase58()));
    const out: string[] = [];
    for (const d of due) {
      const lateMin = Math.round((Date.now() / 1000 - d.dueTs) / 60);
      const label = registry.get(d.group.toBase58())?.label ?? d.group.toBase58();
      let r: Awaited<ReturnType<typeof withdrawGroup>>;
      try {
        r = await withdrawGroup({ connection, mint, treasury: loadKey("treasury"), group: d.group, legs: d.legs, beforeSend: () => lease.assertHeld() });
      } catch (e) {
        out.push(`${label}: withdraw failed (${(e as Error).message.slice(0, 120)}); next tick retries`);
        continue;
      }
      if (r.closing?.signature) opsTx(`closing-price memo ${label} (prices just before the withdraw, shown on the Call page)`, r.closing.signature, "record the last price before trading closes");
      else if (r.closing?.error) log("WARN", `closing-price memo ${label} not sent: ${r.closing.error} (withdraw continues)`);
      for (const sig of r.signatures) opsTx(`withdraw treasury liquidity ${label} (due ${new Date(d.dueTs * 1000).toISOString().slice(0, 16)}Z, ${lateMin} min after due; kickoff from ${d.kickoffFrom})`, sig, "withdraw at kickoff + 15 min");
      if (lateMin > 5) log("WARN", `withdraw ${label} ran ${lateMin} min late`);
      out.push(`${label}: ${r.remaining === 0n ? "withdrawn" : `CRITICAL ${r.remaining} shares left`}`);
    }
    return out.length ? out.join("; ") : "no market due";
  });

  // 5) Reveal (after the withdraw is confirmed on chain): real desks + every call in the run records.
  await job("reveal", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const reader: any = new Program(idl as never, new AnchorProvider(connection, new Wallet(Keypair.generate()), { commitment: "confirmed" }));
    const out: string[] = [];
    const targets = new Map<string, KeyName>();
    for (const d of Object.values(DESK_GATES)) {
      const kp = loadKey(d.key as KeyName);
      for (const c of await reader.account.call.all([{ memcmp: { offset: 8, bytes: deskPda(kp.publicKey).toBase58() } }])) targets.set(c.publicKey.toBase58(), d.key as KeyName);
    }
    for (const g of groups) for (const c of g.calls) targets.set(c.call, c.deskKey);
    for (const [call, key] of targets) {
      const a = await reader.account.call.fetchNullable(new PublicKey(call));
      if (!a || a.revealed || Object.keys(a.result)[0] !== "none") continue;
      const r = await withdrawThenReveal({ connection, mint, treasury: loadKey("treasury"), desk: loadKey(key), call: new PublicKey(call), beforeSend: () => lease.assertHeld(), log: (what, sig) => opsTx(what, sig, "reveal crank") });
      if (r.status !== "not-due") out.push(`${key} ${call.slice(0, 8)}: ${r.status}${r.detail ? ` ${r.detail}` : ""}`);
    }
    return out.length ? out.join("; ") : "nothing due";
  });

  // 6) Resolve when any 2 of 3 result sources agree (ESPN, LiveScore, football-data.org), every 5 min.
  await job("resolve", async () => {
    const r = await resolveGroups(ctx("resolution from two result sources"), groups);
    return r.length ? r.join("; ") : "nothing to resolve";
  });

  // 7) observe_resolution -> settlement delay -> settle -> desk claim -> unlocker claims -> close.
  await job("settle", async () => {
    const r = await settleCalls(ctx("settlement crank"), groups);
    return r.length ? r.join("; ") : "nothing to settle";
  });

  // 7b) After the time-critical chain work (wake order: withdraw -> reveal -> resolve/settle):
  //     demo-user unlocks every call before lock (the Loss path then shows an unlocker refund).
  await job("demo-unlock", async () => {
    const r = await demoUnlocks(ctx("demo-user unlock before lock"), groups);
    return r.length ? r.join("; ") : "nothing to unlock";
  });

  // Desks that sign for real or rehearsal calls (rent payers for backup + web view copies).
  const deskKeys = [...new Set<KeyName>([...Object.values(DESK_GATES).map((d) => d.key as KeyName), ...groups.flatMap((g) => g.calls.map((c) => c.deskKey))])];

  // 7c) Desk SOL: top up below 1.1 SOL to 1.5 from upgrade-authority (never below 1 SOL itself).
  await job("desk-sol", async () => {
    const c = ctx("desk SOL top-up");
    const r = await topUpDesks({ connection, deskKeys: Object.values(DESK_GATES).map((d) => d.key as KeyName), beforeSend: c.beforeSend, tx: c.tx, critical: c.critical });
    return r.length ? r.join("; ") : "desks >= 1.1 SOL";
  });

  // 7d) Web-faucet SOL: refill to the 0.5 SOL cap only when below 0.15 (drain bound).
  await job("faucet-sol", async () => {
    const c = ctx("web-faucet SOL refill");
    return topUpWebFaucet({ connection, beforeSend: c.beforeSend, tx: c.tx, critical: c.critical });
  });
  await job("faucet-usdc", async () => {
    const c = ctx("web-faucet test USDC refill");
    return topUpWebFaucetUsdc({ connection, mint, beforeSend: c.beforeSend, tx: c.tx });
  });

  // 7e) Web view copy (WEB_VIEW_KEY) for every open call that lacks one (backfill included).
  await job("view-copy", async () => {
    const c = ctx("web view copy of the reveal secret");
    const r = await backfillViews({ connection, deskKeys, beforeSend: c.beforeSend, tx: c.tx });
    return `${r.backfilled.length} written${r.backfilled.length ? ` (${r.backfilled.map((x) => x.slice(0, 8)).join(", ")})` : ""}${r.skipped.length ? `; skipped ${r.skipped.join(", ")}` : ""}`;
  });

  // 8) Reveal watchdog -> STATUS.md (every tick) + Telegram.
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

  // 9) Hourly faucet sweep into the treasury (project wallets only, logged in OPS_LOG).
  // OFF since 2026-12-07 09:10Z: the public pm-AMM faucet has a shared daily cap that testers (and
  // other projects) need; we took 80k mUSDC on Dec 6 and it hit the cap on Dec 7. The treasury holds
  // ~93k mUSDC, enough for every remaining market. Set FAUCET_SWEEP=on to run it again.
  await job("faucet-sweep", async () => {
    if (process.env.FAUCET_SWEEP !== "on") return "off (public faucet left to testers)";
    const last = fs.existsSync(SWEEP_STATE) ? (JSON.parse(fs.readFileSync(SWEEP_STATE, "utf8")) as { at: string }).at : null;
    if (last && Date.now() - Date.parse(last) < SWEEP_EVERY_MS) return `next after ${new Date(Date.parse(last) + SWEEP_EVERY_MS).toISOString()}`;
    fs.writeFileSync(SWEEP_STATE, JSON.stringify({ at: new Date().toISOString() })); // before sending: a crash must not re-sweep every tick
    const r = await sweep({ connection, mint, faucetUrl: process.env.PM_AMM_FAUCET_URL!, beforeSend: () => lease.assertHeld(), say: (s) => log("INFO", `sweep: ${s}`) });
    return `claimed ${r.claimed} mUSDC, swept ${r.swept} mUSDC, treasury ${r.treasury} mUSDC`;
  });

  // 10) Publish windows: launch the council run (separate process, "markets" lease) once per window.
  await job("publish-window", async () => {
    const r = publishJob({ beforeLaunch: () => lease.assertHeld() });
    if (r.includes("CRITICAL")) {
      log("CRITICAL", r);
      await alert("publish-window", r);
    }
    return r;
  });

  // 11) Calls table in STATUS.md: every call, status, next action, due time, settle projection.
  await job("calls-table", async () => {
    const now = Math.floor(Date.now() / 1000);
    const rows = await callRows(connection, mint, groups, now);
    writeCallsTable(STATUS, rows, now);
    return `${rows.filter((r) => r.kind === "real").length} real, ${rows.filter((r) => r.kind === "rehearsal").length} rehearsal`;
  });

  // 11b) Practice rounds (user rule, 2026-12-07): after every real-call job; never blocks them.
  await job("practice-rounds", async () => practiceJob(ctx("practice round (random result, not a real match)")));

  // 12) Heartbeat with the next 3 deadlines.
  await job("heartbeat", async () => {
    const next = await nextDeadlines(connection, mint);
    writeHeartbeat({ last_tick_at: new Date().toISOString(), tick: opts.tick, holder: lease.holder, jobs, next_deadlines: next });
    return `next: ${next.map((d) => `${d.kind} ${d.at.slice(11, 16)}Z`).join(", ") || "none"}`;
  });

  // 13) Public heartbeat memo (every 10 min) for the web's /status page.
  await job("public-heartbeat", async () => publicHeartbeat({ connection, signer: loadKey("heartbeat"), tick: opts.tick }));
  return jobs;
}
