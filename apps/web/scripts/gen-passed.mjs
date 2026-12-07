// Build step: snapshot the council's "passed on" decisions (evidence/council/publish-*.json, committed;
// exported and sanitised from research/ by scripts/export-evidence.mjs) into lib/passed.generated.json
// (gitignored) for the Home and Analysts pages. A clean clone builds the same lists.
// Only fixtures that have ALREADY KICKED OFF at build time, that no analyst published, from real (not
// dry) runs. Only a generic category per analyst: no numbers, no outcome, nothing about the lean.
import fs from "node:fs";
import path from "node:path";
const dir = path.resolve(import.meta.dirname, "../../../evidence/council");
const out = path.resolve(import.meta.dirname, "../lib/passed.generated.json");
const now = Date.now();

/** First failed check -> generic category. Order of checks: timing, evidence, confidence. */
export function category(failures) {
  const f = failures?.[0] ?? "";
  if (/^timing/.test(f)) return "timing";
  if (/^evidence: skeptic veto/.test(f)) return "veto";
  if (/^evidence: \d+ of \d+ roles agree/.test(f)) return "agreement";
  if (/^confidence: edge/.test(f)) return "edge";
  if (/^confidence: [\d.]+%/.test(f)) return "confidence";
  return "other";
}

const byEvent = new Map();
const studied = new Map(); // eventId -> { kickoff, published } across every real run
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^publish-.*\.json$/.test(f)).sort() : [];
for (const file of files) {
  const run = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  if (run.dryRun) continue;
  for (const r of run.reports ?? []) {
    const fx = r.fixture;
    const seen = studied.get(fx.eventId) ?? { kickoff: fx.kickoff, published: false };
    seen.published ||= r.decisions.some((d) => d.signature);
    studied.set(fx.eventId, seen);
    if (Date.parse(fx.kickoff) > now) continue; // never before kickoff
    if (r.decisions.some((d) => d.signature)) continue; // got a call
    const desks = Object.fromEntries(r.decisions.map((d) => [d.desk, category(d.plannedPass ? d.finalFailures ?? [] : d.plannedFailures)]));
    byEvent.set(fx.eventId, { eventId: fx.eventId, kickoff: fx.kickoff, home: fx.home, away: fx.away, desks }); // later run wins
  }
}
const passed = [...byEvent.values()].sort((a, b) => b.kickoff.localeCompare(a.kickoff));
const all = [...studied.values()];
const pendingFile = path.join(dir, "pending.json");
const pending = fs.existsSync(pendingFile) ? JSON.parse(fs.readFileSync(pendingFile, "utf8")) : { notKickedOff: 0, notKickedOffPublished: 0 };
const published = all.filter((e) => e.published).length + pending.notKickedOffPublished;
const counts = {
  studied: all.length + pending.notKickedOff,
  published,
  passedOn: all.length + pending.notKickedOff - published,
  passedKickedOff: passed.length, // the listed subset
};
fs.writeFileSync(out, JSON.stringify({ at: new Date(now).toISOString(), counts, passed }) + "\n");
console.log(`passed on: ${counts.studied} studied, ${counts.published} published, ${counts.passedOn} passed on (${passed.length} kicked off and listed)`);
