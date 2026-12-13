import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_SUGGESTED_SIZE_BPS, sizedAmount, suggestedSizeBps } from "../src/sizing.ts";

test("suggestedSizeBps: quarter-Kelly scaled by confidence, clamped at 5%", () => {
  // edge 1000bps at price 5000, confidence 10000 -> Kelly 0.2, quarter = 0.05 -> 500bps (the cap)
  assert.equal(suggestedSizeBps(1_000, 10_000, 5_000), MAX_SUGGESTED_SIZE_BPS);
  // edge 600bps at price 4000, confidence 6000 -> Kelly 0.1 * 0.6 * 0.25 = 0.015 -> 150bps
  assert.equal(suggestedSizeBps(600, 6_000, 4_000), 150);
  // default price 5000: edge 500, confidence 5000 -> 0.1 * 0.5 * 0.25 = 0.0125 -> 125bps
  assert.equal(suggestedSizeBps(500, 5_000), 125);
});

test("suggestedSizeBps: no edge, no confidence, or price 100% means no hint", () => {
  assert.equal(suggestedSizeBps(0, 10_000, 5_000), 0);
  assert.equal(suggestedSizeBps(-200, 10_000, 5_000), 0);
  assert.equal(suggestedSizeBps(500, 0, 5_000), 0);
  assert.equal(suggestedSizeBps(500, 10_000, 10_000), 0);
  assert.equal(suggestedSizeBps(Number.NaN, 10_000, 5_000), 0);
});

test("sizedAmount applies bps in base units, flooring", () => {
  assert.equal(sizedAmount(1_000_000n, 500), 50_000n);
  assert.equal(sizedAmount(999n, 125), 12n); // 999*125/10000 = 12.48 -> 12
  assert.equal(sizedAmount(1_000_000n, 0), 0n);
  assert.equal(sizedAmount(0n, 500), 0n);
});
