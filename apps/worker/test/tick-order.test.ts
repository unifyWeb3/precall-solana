// Wake order (user rule, 2026-12-06): every tick first checks the heartbeat gap, then withdraws
// overdue liquidity, then reveals, then resolves and settles; everything else runs after.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

test("tick runs gap check -> withdraw -> reveal -> resolve -> settle before any other job", () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, "../src/runtime/tick.ts"), "utf8");
  const jobs = [...src.matchAll(/await job\("([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(jobs.slice(0, 5), ["heartbeat-gap", "withdraw", "reveal", "resolve", "settle"]);
  for (const j of ["demo-unlock", "desk-sol", "faucet-sol", "view-copy", "publish-window", "heartbeat"]) assert.ok(jobs.indexOf(j) > 4, `${j} after settle`);
});
