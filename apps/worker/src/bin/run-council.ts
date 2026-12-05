// Run the council on funnel-passing fixtures whose kickoff is inside the timing window now, and
// publish calls for desks whose gates pass. Writes research/evidence/publish-<ts>.json.
//   tsx apps/worker/src/bin/run-council.ts [--dry-run] [--date 2026-12-05] [--limit N]
import "../runtime/env.ts";
import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { DESK_GATES, GATES, type DeskId } from "../council/gates.config.ts";
import { councilLlm } from "../council/model.ts";
import { publishFixture, type PublishReport } from "../publish.ts";
import type { FunnelRow } from "../funnel.ts";
import { loadKey } from "../../../../scripts/keys.ts";
import { conn } from "../../../../scripts/rpc.ts";
import { Lease } from "../runtime/lease.ts";
import { ESPN_HOSTS, fetchEspnSummary } from "../sources/fairPrice.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const args = process.argv.slice(2);
const arg = (k: string) => (args.indexOf(k) >= 0 ? args[args.indexOf(k) + 1] : undefined);
const dryRun = args.includes("--dry-run");
const date = arg("--date");
const limit = Number(arg("--limit") ?? 999);
// --any-lead: dry runs only; skips the lead-time filter so the full path can be exercised early.
const anyLead = args.includes("--any-lead");
if (anyLead && !dryRun) throw new Error("--any-lead is only allowed with --dry-run");
const OPS_LOG = path.join(ROOT, "research/OPS_LOG.md");
const log = (what: string, sig: string) => {
  fs.appendFileSync(OPS_LOG, `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} | ${what} | council run | https://solscan.io/tx/${sig}?cluster=devnet |\n`);
  console.log(what, sig);
};

// Only one process may create markets at a time (the worker loop launches this script; a manual
// run takes the same lease). Renewed while the run lasts; released on exit.
const lease = new Lease("markets");
if (!dryRun) {
  const busy = await lease.acquire();
  if (busy) {
    console.log(`markets lease held by ${busy.holder} until ${busy.expiresAt}; not running`);
    process.exit(2);
  }
  setInterval(() => void lease.acquire().then((b) => b && console.log(`CRITICAL lost markets lease to ${b.holder}`)), 30_000).unref();
}

const funnel = JSON.parse(fs.readFileSync(path.join(ROOT, "research/evidence/funnel-latest.json"), "utf8")) as { rows: FunnelRow[] };
const now = Date.now();
const due = funnel.rows
  .filter((r) => Object.values(r.result).includes("pass"))
  .filter((r) => !date || r.fixture.kickoff.startsWith(date))
  .filter((r) => {
    if (anyLead) return Date.parse(r.fixture.kickoff) > now;
    const lead = Date.parse(r.fixture.kickoff) - now;
    return lead > (GATES.timing.minLeadMin + 15) * 60_000 && lead <= GATES.timing.maxLeadH * 3_600_000;
  })
  .slice(0, limit);
console.log(`${due.length} fixtures due${dryRun ? " (dry run)" : ""}`);

// Inside a publish window, NVIDIA transient retries (5 s / 20 s / 60 s) stop at the window end.
const windowEnd = process.env.PUBLISH_WINDOW_END ? Date.parse(process.env.PUBLISH_WINDOW_END) : undefined;
if (windowEnd) console.log(`publish window ends ${new Date(windowEnd).toISOString()}; no retry past it`);
const llm = councilLlm({ deadlineMs: windowEnd });
const connection = conn();
const keys = { resolver: loadKey("resolver"), treasury: loadKey("treasury"), desks: Object.fromEntries((Object.keys(DESK_GATES) as DeskId[]).map((d) => [d, loadKey(DESK_GATES[d].key)])) as Record<DeskId, ReturnType<typeof loadKey>> };
const reports: PublishReport[] = [];
const EVIDENCE_FILE = path.join(ROOT, `research/evidence/publish-${new Date(now).toISOString().replace(/[:.]/g, "-")}.json`);
function summarize() {
  const published = Object.fromEntries((Object.keys(DESK_GATES) as DeskId[]).map((d) => [DESK_GATES[d].name, reports.flatMap((x) => x.decisions).filter((x) => x.desk === d && x.signature).length]));
  const usage = reports.flatMap((x) => x.council.calls).reduce((a, c) => ({ calls: a.calls + c.attempts, prompt: a.prompt + c.usage.promptTokens, completion: a.completion + c.usage.completionTokens, cached: a.cached + (c.cached ? 1 : 0) }), { calls: 0, prompt: 0, completion: 0, cached: 0 });
  // Per-role retries and failures (a failed role is no vote; nothing about the pick).
  const roles = reports.flatMap((x) => x.council.calls.map((c) => ({ eventId: x.fixture.eventId, ...c })));
  const roleStats = Object.fromEntries(
    [...new Set(roles.map((c) => c.role))].map((role) => {
      const rs = roles.filter((c) => c.role === role);
      return [role, { calls: rs.length, ok: rs.filter((c) => c.ok).length, firstTryValid: rs.filter((c) => c.firstTryValid).length, transientRetries: rs.reduce((a, c) => a + (c.retries?.length ?? 0), 0), failed: rs.filter((c) => !c.ok).map((c) => `${c.eventId}: ${c.error ?? "?"}`) }];
    }),
  );
  // Public summary keeps no outcome: only counts, desks, gates passed and signatures.
  const out = { ranAt: new Date(now).toISOString(), dryRun, model: llm.model, fixtures: due.length, published, usage, roleStats, reports: reports.map((x) => ({ ...x, decisions: x.decisions.map(({ planned, final, ...d }) => ({ ...d, plannedPass: planned.pass, plannedFailures: planned.reasons, finalPass: final?.pass ?? null })) })) };
  return { published, usage, roleStats, out };
}
function writeEvidence() {
  fs.writeFileSync(EVIDENCE_FILE, JSON.stringify(summarize().out, null, 2) + "\n");
}
for (const r of due) {
  const f = r.fixture;
  // ESPN (both hosts, 3 rounds); a fixture whose data cannot be fetched is skipped, never the whole run.
  let summary: unknown;
  try {
    const got = await fetchEspnSummary(f.league, f.eventId);
    summary = got.body;
    if (got.host !== ESPN_HOSTS[0]) console.log(`${f.eventId}: ESPN via ${got.host}`);
  } catch (e) {
    console.log(`${f.eventId}: ${(e as Error).message}; skipped`);
    continue;
  }
  try {
    if (!dryRun) lease.assertHeld();
    reports.push(await publishFixture({ fixture: f, summary, llm, connection, mint: new PublicKey(process.env.USDC_MINT!), keys, dryRun, log }));
    writeEvidence(); // after every fixture: the worker crank (demo unlock, settle) sees new calls at once
  } catch (e) {
    console.log(`${f.eventId}: ${(e as Error).message}`);
  }
}
writeEvidence();
const { published, usage, roleStats } = summarize();
for (const [role, st] of Object.entries(roleStats)) console.log(`role ${role}: ${st.ok}/${st.calls} ok, ${st.transientRetries} transient retries${st.failed.length ? `; failed: ${st.failed.join(" | ")}` : ""}`);
console.log(JSON.stringify({ published, usage }));
if (!dryRun) await lease.release();
process.exit(0);
