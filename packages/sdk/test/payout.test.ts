import assert from "node:assert/strict";
import { test } from "node:test";
import { lossSplit } from "../src/payout.ts";

test("lossSplit matches the program's math (same vectors as math.rs)", () => {
  assert.deepEqual(lossSplit(1_000_001n, 333_337n, 3), { sharePerUnlocker: 166_667n, insurance: 500_000n });
  assert.deepEqual(lossSplit(1_000_000n, 10n, 2), { sharePerUnlocker: 10n, insurance: 999_980n });
  assert.deepEqual(lossSplit(10n, 1n, 0), { sharePerUnlocker: 0n, insurance: 10n });
  for (const [bond, price, n] of [[5_000_000n, 1_000_000n, 5], [5_000_001n, 3n, 5]] as const) {
    const s = lossSplit(bond, price, n);
    assert.equal(s.sharePerUnlocker * BigInt(n) + s.insurance, bond);
    assert.ok(s.insurance >= bond / 2n);
  }
});
