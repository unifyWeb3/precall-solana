// Copy the council run records (../research/evidence/publish-*.json, outside git) into evidence/council/
// for the repository and the web build, sanitised:
//   - real runs only (dryRun false);
//   - only fixtures that have kicked off; the rest become a bare count ("pending"), no teams or ids;
//   - per-role call metadata kept (role, ok, attempts, tokens, ms); provider error text dropped.
// The records hold no picks, salts or reasoning (those exist only on chain, encrypted, until reveal).
// Run before every web deploy (scripts/deploy-web.sh does). Usage: node scripts/export-evidence.mjs
import fs from "node:fs";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
const src = path.resolve(root, "../research/evidence");
const out = path.join(root, "evidence/council");
if (!fs.existsSync(src)) {
  console.log("export-evidence: ../research/evidence not found; keeping evidence/council as committed");
  process.exit(0);
}
fs.mkdirSync(out, { recursive: true });
const now = Date.now();
const SECRETISH = /salt|api[-_]?key|secret|nvapi-|sk-[a-z0-9]|@[a-z0-9-]+\.[a-z]{2,}/i;
let files = 0, kept = 0;
const pendingIds = new Map(); // eventId -> published by any desk
for (const f of fs.readdirSync(src).filter((f) => /^publish-.*\.json$/.test(f)).sort()) {
  const r = JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
  if (r.dryRun) continue;
  const reports = [];
  for (const x of r.reports ?? []) {
    if (!(Date.parse(x.fixture.kickoff) <= now)) {
      pendingIds.set(x.fixture.eventId, Boolean(pendingIds.get(x.fixture.eventId)) || x.decisions.some((d) => d.signature));
      continue;
    }
    reports.push({
      fixture: x.fixture,
      model: x.model,
      group: x.group,
      marketSignatures: x.marketSignatures,
      council: { calls: (x.council?.calls ?? []).map(({ error, ...c }) => ({ ...c, failed: Boolean(error) })) },
      decisions: x.decisions,
    });
  }
  const clean = { ranAt: r.ranAt, model: r.model, published: r.published, usage: r.usage, roleStats: r.roleStats, reports };
  const text = JSON.stringify(clean, null, 1) + "\n";
  if (SECRETISH.test(text)) throw new Error(`export-evidence: ${f} still matches a secret pattern; not written`);
  fs.writeFileSync(path.join(out, f), text);
  files++;
  kept += reports.length;
}
// Studied but not kicked off yet: a bare count, deduplicated across runs.
fs.writeFileSync(path.join(out, "pending.json"), JSON.stringify({ at: new Date(now).toISOString(), notKickedOff: pendingIds.size, notKickedOffPublished: [...pendingIds.values()].filter(Boolean).length }) + "\n");
console.log(`export-evidence: ${files} runs, ${kept} kicked-off fixture reports, ${pendingIds.size} fixtures not yet kicked off (count only)`);
