import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { utils } from "@anchor-lang/core";
import { LAST_OPEN, MAX_OPEN_ROUNDS, PRACTICE_LABEL, ROUND_EVERY_SECS, pickLeg, resultLeg, roundDue, roundGroups, type Round } from "../src/practice/rounds.ts";

const hashOf = (bytes: Buffer) => utils.bytes.bs58.encode(bytes);

test("practice result: block hash as a 256-bit number mod 3", () => {
  for (const n of [0n, 1n, 2n, 3n, 4n, 255n, 2n ** 255n + 7n]) {
    const b = Buffer.from(n.toString(16).padStart(64, "0"), "hex");
    assert.equal(resultLeg(hashOf(b)), Number(n % 3n));
  }
});

test("practice pick: sha256(block hash || salt) mod 3, and outcomes mix", () => {
  const block = hashOf(crypto.randomBytes(32));
  const salt = crypto.randomBytes(32).toString("hex");
  const d = crypto.createHash("sha256").update(Buffer.concat([Buffer.from(utils.bytes.bs58.decode(block)), Buffer.from(salt, "hex")])).digest();
  assert.equal(pickLeg(block, salt), Number(BigInt(`0x${d.toString("hex")}`) % 3n));
  const seen = new Set(Array.from({ length: 60 }, () => resultLeg(hashOf(crypto.randomBytes(32)))));
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
});

test("practice schedule: every 4 h, at most 2 open, none after Dec 16", () => {
  const now = LAST_OPEN - 10 * 3600;
  assert.equal(roundDue({ now, lastOpenedAt: null, openCount: 0 }), true);
  assert.equal(roundDue({ now, lastOpenedAt: now - ROUND_EVERY_SECS + 60, openCount: 1 }), false);
  assert.equal(roundDue({ now, lastOpenedAt: now - ROUND_EVERY_SECS, openCount: 1 }), true);
  assert.equal(roundDue({ now, lastOpenedAt: now - 10 * ROUND_EVERY_SECS, openCount: MAX_OPEN_ROUNDS }), false);
  assert.equal(roundDue({ now: LAST_OPEN, lastOpenedAt: null, openCount: 0 }), false);
});

test("practice rounds are labelled and kept out of the real registry kinds", () => {
  const r = { round: 3, label: PRACTICE_LABEL, group: "G", call: "C", lockTs: 1_800_000_000, endTs: 1_800_007_260 } as Round;
  const [g] = roundGroups([r]);
  assert.equal(g!.kind, "practice");
  assert.match(g!.label, /^Practice round \(random result, not a real match\) #3$/);
  assert.equal(g!.practice!.endTs, r.endTs);
});
