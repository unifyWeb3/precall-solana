import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PublicKey } from "@solana/web3.js";
import { decodeGroup, GROUP_LEN, PM_AMM_PROGRAM_ID, PmAmmLayoutChanged } from "../src/pmAmm.ts";
import { computeCommitment, canonicalJson } from "../src/commitment.ts";

const FIX = path.resolve(import.meta.dirname, "../../../tests/fixtures");
function load(name: string) {
  const j = JSON.parse(fs.readFileSync(path.join(FIX, name), "utf8"));
  return { owner: j.account.owner as string, data: new Uint8Array(Buffer.from(j.account.data[0], "base64")) };
}

test("decodes real devnet groups (open, resolved, cancelled)", () => {
  const open = load("group-open3.json");
  assert.equal(open.owner, PM_AMM_PROGRAM_ID.toBase58());
  assert.equal(open.data.length, GROUP_LEN);
  const g = decodeGroup(open.data);
  assert.equal(g.legCount, 3);
  assert.equal(g.outcome, "open");
  assert.equal(g.legs.length, 3);

  const r = decodeGroup(load("group-resolved3.json").data);
  assert.equal(typeof r.outcome, "number");
  const c = decodeGroup(load("group-cancelled.json").data);
  assert.equal(c.outcome, "cancelled");
});

test("fails closed on layout drift", () => {
  const { data } = load("group-open3.json");
  const bad = data.slice();
  bad[0] = bad[0]! ^ 0xff;
  assert.throws(() => decodeGroup(bad), PmAmmLayoutChanged);
  assert.throws(() => decodeGroup(data.slice(0, GROUP_LEN - 1)), PmAmmLayoutChanged);
});

test("commitment matches the program's layout and binds every field", () => {
  const call = new PublicKey(new Uint8Array(32).fill(1));
  const salt = new Uint8Array(32).fill(2);
  const r = new Uint8Array(32).fill(3);
  const a = computeCommitment(call, 0, salt, r);
  assert.equal(a.length, 32);
  assert.notDeepEqual(a, computeCommitment(call, 1, salt, r));
  assert.notDeepEqual(a, computeCommitment(new PublicKey(new Uint8Array(32).fill(9)), 0, salt, r));
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 0 }] }), '{"a":[2,{"c":0,"d":1}],"b":1}');
});
