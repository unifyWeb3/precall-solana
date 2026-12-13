import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { funnelFixture, stageCounts } from "../src/funnel.ts";

const file = path.resolve(import.meta.dirname, "../cache/espn/summary-401879213.json");
const has = fs.existsSync(file);

test("funnel row carries per-desk stage, reason, providers and tags for the audit trail", { skip: !has }, () => {
  const summary = JSON.parse(fs.readFileSync(file, "utf8"));
  // Kickoff 12:30Z Dec 5; evaluate at 08:00Z (4.5h lead, inside both desks' windows).
  const row = funnelFixture(
    { kickoff: "2026-12-05T12:30:00Z", league: "eng.1", eventId: "401879213", home: "Chelsea", away: "Liverpool" },
    summary,
    new Date("2026-12-05T08:00:00Z"),
    new Date("2026-12-07T05:00:00Z"),
  );
  assert.ok(row.fair, "fair prices recorded");
  assert.deepEqual([...(row.providers ?? [])].sort(), ["DraftKings", "ESPN"]);
  for (const t of ["market_odds", "form_stats", "standings"]) assert.ok(row.tags?.includes(t), `tag ${t} present`);
  assert.ok(["pass", "liquidity"].includes(row.result.sharp), `sharp result recorded (${row.result.sharp})`);
  if (row.result.sharp !== "pass") assert.ok(row.reason.sharp.length > 0, "failing stage carries a reason");
  const counts = stageCounts([row], "sharp");
  assert.equal(counts.fixtures, 1);
});

test("funnel row with no summary fails at odds with a reason, no providers/tags", () => {
  const row = funnelFixture(
    { kickoff: "2026-12-05T12:30:00Z", league: "eng.1", eventId: "none", home: "A", away: "B" },
    null,
    new Date("2026-12-05T08:00:00Z"),
    new Date("2026-12-07T05:00:00Z"),
  );
  assert.equal(row.result.sharp, "odds");
  assert.equal(row.result.volume, "odds");
  assert.ok(row.reason.sharp.length > 0);
  assert.equal(row.providers, undefined);
});
