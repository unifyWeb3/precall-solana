import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { devig, fairPriceFromEspnSummary, impliedFromMoneyline } from "../src/sources/fairPrice.ts";

test("moneyline conversion", () => {
  assert.equal(impliedFromMoneyline(100), 0.5);
  assert.ok(Math.abs(impliedFromMoneyline(-150) - 0.6) < 1e-12);
  assert.ok(Math.abs(impliedFromMoneyline(235) - 100 / 335) < 1e-12);
});

test("de-vig sums to 1", () => {
  const p = devig([0.3, 0.26, 0.49]);
  assert.ok(Math.abs(p[0] + p[1] + p[2] - 1) < 1e-12);
});

test("Chelsea v Liverpool summary (cached ESPN, Dec 3) gives a fair 1X2 price", () => {
  const file = path.resolve(import.meta.dirname, "../cache/espn/summary-401879213.json");
  if (!fs.existsSync(file)) return; // cache is local-only (gitignored)
  const f = fairPriceFromEspnSummary(JSON.parse(fs.readFileSync(file, "utf8")));
  assert.ok(f);
  assert.ok(Math.abs(f.probs.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(f.overround > 0 && f.overround < 0.15);
  // DraftKings had Liverpool (away) as favourite: LIV +105, CHE +235, draw +285.
  assert.ok(f.probs[2] > f.probs[0] && f.probs[2] > f.probs[1]);
});

test("missing or malformed odds -> null, never a guess", () => {
  assert.equal(fairPriceFromEspnSummary({}), null);
  assert.equal(fairPriceFromEspnSummary({ pickcenter: [{ homeTeamOdds: { moneyLine: 0 } }] }), null);
  assert.equal(fairPriceFromEspnSummary("garbage"), null);
});
