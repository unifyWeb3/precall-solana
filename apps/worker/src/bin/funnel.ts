// Run the code-only funnel on every fixture that finishes before the demo cutoff.
// Refreshes ESPN summaries (1 req/s), writes research/evidence/funnel-<ts>.json, prints counts.
//   tsx apps/worker/src/bin/funnel.ts [--cached] [--finish-before 2026-12-07T05:00:00Z]
import fs from "node:fs";
import path from "node:path";
import { fetchEspnSummary } from "../sources/fairPrice.ts";
import { funnelFixture, stageCounts, type Fixture, type FunnelRow } from "../funnel.ts";
import { DESK_GATES, type DeskId } from "../council/gates.config.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const CACHE = path.join(ROOT, "apps/worker/cache/espn");
const args = process.argv.slice(2);
const cached = args.includes("--cached");
const fbIdx = args.indexOf("--finish-before");
const finishBefore = new Date(fbIdx >= 0 ? args[fbIdx + 1]! : "2026-12-07T05:00:00Z"); // Dec 7 00:00 ET
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "research/evidence/espn_fixtures_dec3-8.json"), "utf8")) as string[][];
const fixtures: Fixture[] = raw.map(([kickoff, league, eventId, home, away]) => ({ kickoff: kickoff!, league: league!, eventId: eventId!, home: home!, away: away! }));

const fetchFailures: string[] = [];
async function summary(f: Fixture): Promise<unknown | null> {
  const file = path.join(CACHE, `summary-${f.eventId}.json`);
  if (cached && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const { body } = await fetchEspnSummary(f.league, f.eventId);
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(body));
    return body;
  } catch (e) {
    // A live run never falls back to an older cached summary: stale odds would pass as fresh.
    fetchFailures.push(`${f.eventId}: ${(e as Error).message.slice(0, 120)}`);
    return null;
  }
}

const now = new Date();
const inWindow = fixtures.filter((f) => Date.parse(f.kickoff) + 2 * 3_600_000 <= finishBefore.getTime());
const rows: FunnelRow[] = [];
for (const f of inWindow) rows.push(funnelFixture(f, await summary(f), now, finishBefore));
const counts = Object.fromEntries((Object.keys(DESK_GATES) as DeskId[]).map((d) => [DESK_GATES[d].name, stageCounts(rows, d)]));
const out = { ranAt: now.toISOString(), finishBefore: finishBefore.toISOString(), source: cached ? "cached ESPN" : "live ESPN", fetchFailures, counts, rows };
const file = path.join(ROOT, `research/evidence/funnel-${now.toISOString().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
fs.writeFileSync(path.join(ROOT, "research/evidence/funnel-latest.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(counts, null, 2));
for (const r of rows) console.log(r.fixture.kickoff, r.fixture.eventId, `${r.fixture.home} v ${r.fixture.away}`.padEnd(44), "sharp:", r.result.sharp, "volume:", r.result.volume, r.seedUsdc ?? "", r.reason.sharp || "");
console.log(`-> ${path.relative(ROOT, file)}`);
