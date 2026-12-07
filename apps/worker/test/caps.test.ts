import { test } from "node:test";
import assert from "node:assert/strict";
import { CAPS } from "../../web/lib/caps.ts";
import { FUNNEL } from "../src/council/gates.config.ts";
import { MAX_OPEN_ROUNDS, ROUND_EVERY_SECS } from "../src/practice/rounds.ts";
import { PAYOUT_CAP_BPS } from "../../web/lib/copy.ts";

test("caps shown on the site match the worker's constants", async () => {
  const { CALL_TERMS } = await import("../src/publish.ts");
  assert.equal(CAPS.stakeRaw, CALL_TERMS.bondRaw);
  assert.equal(CAPS.unlockRaw, CALL_TERMS.unlockPriceRaw);
  assert.equal(CAPS.maxSeedPerLegUsdc, FUNNEL.maxSeedPerLegUsdc);
  assert.equal(CAPS.payoutCapBps, PAYOUT_CAP_BPS);
  assert.equal(CAPS.practice.maxOpen, MAX_OPEN_ROUNDS);
  assert.equal(CAPS.practice.everyH * 3600, ROUND_EVERY_SECS);
});
