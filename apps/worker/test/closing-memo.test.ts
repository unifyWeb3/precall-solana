import { test } from "node:test";
import assert from "node:assert/strict";
import { closingMemo } from "../src/crank/withdraw.ts";

test("closing-price memo: bps per leg, parseable, small", () => {
  const g = "ASArnXKKQgSKZkGkWQSKvfyCBzep6wmNZBfFoHNCG8zd";
  const m = closingMemo(g, [0.46061, 0.24472, 0.29434], 1796565600);
  assert.equal(m, `precall-close v1 group=${g} p=4606,2447,2943 t=1796565600`);
  const r = /^precall-close v1 group=(\w+) p=(\d+),(\d+),(\d+) t=(\d+)$/.exec(m);
  assert.ok(r);
  assert.equal(r[1], g);
  assert.ok(Buffer.byteLength(m) < 200);
});

import { heartbeatMemo } from "../src/runtime/publicHeartbeat.ts";
test("public heartbeat memo: tick and time only", () => {
  assert.equal(heartbeatMemo(42, new Date("2026-12-06T20:30:05.123Z")), "precall-heartbeat v1 tick=42 at=2026-12-06T20:30:05Z");
});
