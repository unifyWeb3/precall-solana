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

import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { publicHeartbeat } from "../src/runtime/publicHeartbeat.ts";
test("public heartbeat: a hung RPC is cut off, and is not retried within 10 min", async () => {
  const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hb-")), "state.json");
  const never = () => new Promise(() => {});
  const hung = { getLatestBlockhash: never, sendTransaction: never, sendRawTransaction: never, confirmTransaction: never } as never;
  const t0 = Date.now();
  await assert.rejects(publicHeartbeat({ connection: hung, signer: Keypair.generate(), tick: 1, timeoutMs: 200, stateFile }), /skipped/);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(await publicHeartbeat({ connection: hung, signer: Keypair.generate(), tick: 2, timeoutMs: 200, stateFile }), "not due");
});
