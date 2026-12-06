// One fixture through the resolver decision: npx tsx --env-file=.env scripts/debug/try-results.ts <league> <espnEventId> <home> <away> <kickoffIso>
import { allReadings, decide } from "../../apps/worker/src/results/sources.ts";
const [league, eventId, home, away, kickoff] = process.argv.slice(2) as [string, string, string, string, string];
const f = { league, eventId, home, away, kickoff };
const { readings, errors } = await allReadings(f);
console.log(JSON.stringify({ readings: readings.map(({ source, state, home: h, away: a, url, sha256 }) => ({ source, state, score: `${h}-${a}`, url: url.replace(/api-key=[A-Za-z0-9-]+/g, "api-key=REDACTED"), sha256 })), errors, decision: decide({ readings, firstFinalSeenAt: null, now: Date.now() / 1000, kickoffTs: Date.parse(kickoff) / 1000 }) }, null, 2));
process.exit(0);
