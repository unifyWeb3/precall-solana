import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { buildPacket } from "../src/council/evidence.ts";
import { evaluateGates, type MarketCheck, type RoleVote } from "../src/council/gates.ts";
import { GATE_BITS } from "../src/council/gates.config.ts";

const file = path.resolve(import.meta.dirname, "../cache/espn/summary-401879213.json");
const has = fs.existsSync(file);
const fetchedAt = new Date("2026-12-05T08:00:00Z"); // kickoff 12:30Z -> 4.5 h lead
const now = new Date("2026-12-05T09:00:00Z");

const market = (prices: [number, number, number]): MarketCheck => ({ impactPtsAtKickoff: 2, groupDriftPts: 0.5, prices, oddsFetchedAt: "2026-12-05T08:30:00Z" });
const vote = (outcome: RoleVote["outcome"], probability: number, citations: string[]): RoleVote => ({ outcome, probability, rationale: "", citations });

test("packet from cached CHE v LIV summary has the required fields and two providers", { skip: !has }, () => {
  const p = buildPacket("401879213", JSON.parse(fs.readFileSync(file, "utf8")), fetchedAt);
  assert.equal(p.home, "Chelsea");
  assert.ok(p.items.some((i) => i.id === "odds"));
  assert.ok(p.items.some((i) => i.id.startsWith("form.home.")) && p.items.some((i) => i.id.startsWith("form.away.")));
  assert.ok(p.items.some((i) => i.id === "table.home") && p.items.some((i) => i.id === "table.away"));
  assert.equal(p.providers.size, 2);
});

test("gates: agreeing, cited, edged council passes all four", { skip: !has }, () => {
  const packet = buildPacket("401879213", JSON.parse(fs.readFileSync(file, "utf8")), fetchedAt);
  const c = ["odds", "form.away.1", "table.away", "h2h", "form.home.1"];
  const r = evaluateGates({
    packet,
    votes: { tactical: vote("away", 0.56, c.slice(0, 2)), stats: vote("away", 0.55, c.slice(1, 3)), squad: vote("away", 0.54, c.slice(3, 5)), context: vote("draw", 0.3, ["h2h"]) },
    skeptic: { counterpoints: [{ text: "Chelsea strong at home", severity: "high", citations: ["form.home.1"], addressedBy: ["stats"] }] },
    market: market([0.29, 0.25, 0.46]),
    now,
  });
  assert.deepEqual(r.reasons, []);
  assert.equal(r.bitmap, 15);
  assert.equal(r.outcome, "away");
  assert.ok(Math.abs(r.edgePts! - 9) < 1e-9);
});

test("gates: fabricated citations, thin edge, unaddressed skeptic veto and bad timing each fail", { skip: !has }, () => {
  const packet = buildPacket("401879213", JSON.parse(fs.readFileSync(file, "utf8")), fetchedAt);
  const base = { tactical: vote("away", 0.5, ["odds", "made.up"]), stats: vote("away", 0.5, ["form.away.1"]), squad: vote("away", 0.5, ["table.away", "h2h"]), context: vote("abstain", 0, []) };
  const thin = evaluateGates({ packet, votes: base, skeptic: { counterpoints: [] }, market: market([0.29, 0.25, 0.46]), now });
  assert.equal(thin.bitmap & GATE_BITS.confidence, 0); // edge 4 pts < 6
  assert.equal(thin.bitmap & GATE_BITS.evidence, GATE_BITS.evidence); // made.up dropped, 4 distinct remain
  const veto = evaluateGates({ packet, votes: base, skeptic: { counterpoints: [{ text: "x", severity: "high", citations: [], addressedBy: ["context"] }] }, market: market([0.29, 0.25, 0.4]), now });
  assert.equal(veto.bitmap & GATE_BITS.evidence, 0); // only the abstaining role "addressed" it
  const late = evaluateGates({ packet, votes: base, skeptic: { counterpoints: [] }, market: market([0.29, 0.25, 0.4]), now: new Date("2026-12-05T12:00:00Z") });
  assert.equal(late.bitmap & GATE_BITS.timing, 0); // 30 min < 45
  const uncited = evaluateGates({ packet, votes: { ...base, tactical: vote("away", 0.5, ["nope"]) }, skeptic: { counterpoints: [] }, market: market([0.29, 0.25, 0.4]), now });
  assert.equal(uncited.bitmap & GATE_BITS.evidence, 0); // 2 valid voters < 3
});

test("Volume desk passes a 4-point edge that Sharp rejects; both share evidence rules", { skip: !has }, async () => {
  const { VOLUME_GATES } = await import("../src/council/gates.config.ts");
  const packet = buildPacket("401879213", JSON.parse(fs.readFileSync(file, "utf8")), fetchedAt);
  const c = ["odds", "form.away.1", "table.away", "h2h"];
  const votes = { tactical: vote("away", 0.5, c.slice(0, 2)), stats: vote("away", 0.5, c.slice(2)), squad: vote("away", 0.5, ["odds"]), context: vote("abstain", 0, []) };
  const args = { packet, votes, skeptic: { counterpoints: [] }, market: market([0.29, 0.25, 0.46]), now };
  assert.equal(evaluateGates(args).bitmap & GATE_BITS.confidence, 0);
  assert.equal(evaluateGates({ ...args, gates: VOLUME_GATES }).bitmap, 15);
  const thinEvidence = { ...votes, stats: vote("away", 0.5, ["nope"]) };
  assert.equal(evaluateGates({ ...args, votes: thinEvidence, gates: VOLUME_GATES }).bitmap & GATE_BITS.evidence, 0);
});
