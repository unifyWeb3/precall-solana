import { espnReading, secondReading, decide } from "../../apps/worker/src/results/sources.ts";
for (const f of [
  { league: "ger.1", eventId: "401884718", home: "Bayern Munich", away: "SC Paderborn 07", kickoff: "2026-12-04T19:30Z" },
  { league: "ger.1", eventId: "401884717", home: "RB Leipzig", away: "Mainz", kickoff: "2026-12-05T14:30Z" },
  { league: "ger.1", eventId: "401884714", home: "Eintracht Frankfurt", away: "Werder Bremen", kickoff: "2026-12-05T17:30Z" },
  { league: "ger.1", eventId: "401884713", home: "FC Augsburg", away: "FC Cologne", kickoff: "2026-12-05T14:30Z" },
  { league: "eng.1", eventId: "401878749", home: "Tottenham Hotspur", away: "Fulham", kickoff: "2026-12-03T20:00Z" },
]) {
  const e = await espnReading(f); const s = await secondReading(f);
  const d = decide({ espn: e, second: s, firstFinalSeenAt: null, now: Date.now() / 1000, kickoffTs: Date.parse(f.kickoff) / 1000 });
  console.log(f.home, "v", f.away, "| espn", e.state, e.home, e.away, "|", s?.source, s?.state, s?.home, s?.away, s?.names, "|", JSON.stringify(d));
}
