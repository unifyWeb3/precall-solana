// Runs the real resolver decision (ESPN + second source) on every finished Dec 5 fixture of the
// non-German leagues in the fixture file. Read-only: prints the decision, nothing is sent.
import fs from "node:fs";
import { espnReading, secondReading, decide } from "../../apps/worker/src/results/sources.ts";
const raw = JSON.parse(fs.readFileSync("research/evidence/espn_fixtures_dec3-8.json", "utf8")) as string[][];
const day = process.argv[2] ?? "2026-12-05";
let resolve = 0, other = 0;
for (const [kickoff, league, eventId, home, away] of raw.filter((r) => r[0]!.startsWith(day) && r[1] !== "ger.1")) {
  const f = { league: league!, eventId: eventId!, home: home!, away: away!, kickoff: kickoff! };
  try {
    const [e, s] = await Promise.all([espnReading(f), secondReading(f)]);
    const d = decide({ espn: e, second: s, firstFinalSeenAt: null, now: Date.now() / 1000, kickoffTs: Date.parse(kickoff!) / 1000 });
    d.kind === "resolve" ? resolve++ : other++;
    console.log(league, `${home} v ${away}`.padEnd(40), "| espn", e.state, `${e.home}-${e.away}`, "|", s?.source, s?.state, `${s?.home}-${s?.away}`, "|", d.kind, d.reason);
  } catch (err) {
    other++;
    console.log(league, home, "v", away, "ERROR", (err as Error).message.slice(0, 120));
  }
}
console.log(`resolve ${resolve}, not resolve ${other}`);
process.exit(0);
