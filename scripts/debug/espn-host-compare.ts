// Compare the evidence packet built from site.web.api.espn.com with the cached site.api.espn.com
// summary for the same event (same keys, odds, evidence ids).
import fs from "node:fs";
import { buildPacket } from "../../apps/worker/src/council/evidence.ts";
const [cachedPath, webPath, id] = process.argv.slice(2) as [string, string, string];
const a = JSON.parse(fs.readFileSync(cachedPath, "utf8"));
const b = JSON.parse(fs.readFileSync(webPath, "utf8"));
const keys = (o: object) => Object.keys(o).sort().join(",");
console.log("top-level keys equal:", keys(a) === keys(b), keys(a) === keys(b) ? "" : `\n cached: ${keys(a)}\n web:    ${keys(b)}`);
const now = new Date();
const pa = buildPacket(id, a, now), pb = buildPacket(id, b, now);
console.log("fair price cached:", pa.fair?.probs.map((x) => x.toFixed(3)), "web:", pb.fair?.probs.map((x) => x.toFixed(3)));
console.log("evidence ids equal:", pa.items.map((i) => i.id).join() === pb.items.map((i) => i.id).join(), pa.items.length, pb.items.length);
console.log("kickoff:", pa.kickoff, pb.kickoff);
