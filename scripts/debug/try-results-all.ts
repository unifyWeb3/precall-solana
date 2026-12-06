// Runs the real resolver decision (any 2 of ESPN, LiveScore, football-data.org agree) on every
// fixture of one UTC date in the fixture file. Read-only: prints readings and the decision; sends nothing.
// npx tsx --env-file=.env scripts/debug/try-results-all.ts 2026-12-05 [--all-leagues]
import fs from "node:fs";
import { allReadings, decide, type Reading } from "../../apps/worker/src/results/sources.ts";
const raw = JSON.parse(fs.readFileSync("research/evidence/espn_fixtures_dec3-8.json", "utf8")) as string[][];
const day = process.argv[2] ?? "2026-12-05";
const rows = raw.filter((r) => r[0]!.startsWith(day) && (process.argv.includes("--all-leagues") || r[1] !== "ger.1"));
const show = (r?: Reading) => (r ? `${r.state}${r.home !== null ? ` ${r.home}-${r.away}` : ""}` : "-");
const tally: Record<string, number> = {};
const disagreements: string[] = [];
for (const [kickoff, league, eventId, home, away] of rows) {
  const f = { league: league!, eventId: eventId!, home: home!, away: away!, kickoff: kickoff! };
  const { readings, errors } = await allReadings(f);
  const d = decide({ readings, firstFinalSeenAt: Date.parse(kickoff!) / 1000, now: Date.now() / 1000, kickoffTs: Date.parse(kickoff!) / 1000 });
  const by = (s: string) => readings.find((r) => r.source === s);
  const scores = new Set(readings.filter((r) => r.state === "final").map((r) => `${r.home}-${r.away}`));
  const states = new Set(readings.map((r) => r.state));
  if (scores.size > 1 || states.size > 1 || errors.some((e) => e.error !== "league not covered")) disagreements.push(`${league} ${home} v ${away}: espn ${show(by("espn"))} | livescore ${show(by("livescore"))} | football-data ${show(by("football-data"))}${errors.length ? ` | errors: ${errors.map((e) => `${e.source} ${e.error}`).join("; ")}` : ""}`);
  tally[d.kind] = (tally[d.kind] ?? 0) + 1;
  console.log(league, `${home} v ${away}`.padEnd(38), "| espn", show(by("espn")).padEnd(9), "| livescore", show(by("livescore")).padEnd(9), "| football-data", show(by("football-data")).padEnd(9), "|", d.kind, "agreed" in d ? d.agreed.join("+") : d.reason);
}
console.log(`\n${rows.length} fixtures:`, JSON.stringify(tally));
console.log(disagreements.length ? `Any difference between sources (${disagreements.length}):\n  ${disagreements.join("\n  ")}` : "No source differed on any fixture.");
process.exit(0);
