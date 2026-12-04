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

const llm = councilLlm();
const connection = conn();
const keys = { resolver: loadKey("resolver"), treasury: loadKey("treasury"), desks: Object.fromEntries((Object.keys(DESK_GATES) as DeskId[]).map((d) => [d, loadKey(DESK_GATES[d].key)])) as Record<DeskId, ReturnType<typeof loadKey>> };
const reports: PublishReport[] = [];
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
  } catch (e) {
    console.log(`${f.eventId}: ${(e as Error).message}`);
  }
}
const published = Object.fromEntries((Object.keys(DESK_GATES) as DeskId[]).map((d) => [DESK_GATES[d].name, reports.flatMap((x) => x.decisions).filter((x) => x.desk === d && x.signature).length]));
const usage = reports.flatMap((x) => x.council.calls).reduce((a, c) => ({ calls: a.calls + c.attempts, prompt: a.prompt + c.usage.promptTokens, completion: a.completion + c.usage.completionTokens, cached: a.cached + (c.cached ? 1 : 0) }), { calls: 0, prompt: 0, completion: 0, cached: 0 });
// Public summary keeps no outcome: only counts, desks, gates passed and signatures.
const out = { ranAt: new Date(now).toISOString(), dryRun, model: llm.model, fixtures: due.length, published, usage, reports: reports.map((x) => ({ ...x, decisions: x.decisions.map(({ planned, final, ...d }) => ({ ...d, plannedPass: planned.pass, plannedFailures: planned.reasons, finalPass: final?.pass ?? null })) })) };
fs.writeFileSync(path.join(ROOT, `research/evidence/publish-${new Date(now).toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ published, usage }));
if (!dryRun) await lease.release();
process.exit(0);
