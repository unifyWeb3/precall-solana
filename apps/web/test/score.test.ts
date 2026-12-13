import assert from "node:assert/strict";
import { test } from "node:test";
import { deskNetRaw, deskRoi, shrunkWinRate } from "../lib/score.ts";

const BOND = 20_000_000; // 20 USDC raw
const PRICE = 1_000_000; // 1 USDC raw

test("deskNetRaw mirrors claim_desk: win keeps unlock revenue, loss loses the bond, void is zero", () => {
  assert.equal(deskNetRaw({ result: "win", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 3 }), 3 * PRICE);
  assert.equal(deskNetRaw({ result: "loss", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 3 }), -BOND);
  assert.equal(deskNetRaw({ result: "noReveal", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 0 }), -BOND);
  assert.equal(deskNetRaw({ result: "void", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 3 }), 0);
});

test("deskRoi is total net over total settled bond, null when nothing settled", () => {
  assert.equal(deskRoi([]), null);
  assert.equal(deskRoi([{ result: "win", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 2 }]), 0.1);
  assert.equal(deskRoi([{ result: "loss", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 9 }]), -1);
  const mixed = deskRoi([
    { result: "win", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 4 },
    { result: "loss", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 4 },
    { result: "void", bondRaw: BOND, unlockRaw: PRICE, unlockCount: 4 },
  ]);
  assert.ok(Math.abs(mixed! - -16 / 60) < 1e-12);
});

test("shrunkWinRate dampens tiny samples by n/(n+4)", () => {
  assert.equal(shrunkWinRate(0, 0), null);
  assert.equal(shrunkWinRate(1, 0), 0.2); // one win: 100% * 1/5
  assert.equal(shrunkWinRate(0, 1), 0);
  assert.ok(Math.abs(shrunkWinRate(9, 1)! - 0.9 * (10 / 14)) < 1e-12);
  assert.ok(shrunkWinRate(9, 1)! > shrunkWinRate(1, 0)!);
});
