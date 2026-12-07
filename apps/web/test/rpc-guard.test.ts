import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { utils } from "@anchor-lang/core";
import { Buckets, PRECALL, checkCall } from "../lib/server/rpcGuard.ts";

const payer = Keypair.generate();
const tx = (...ixs: TransactionInstruction[]) => {
  const t = new Transaction({ feePayer: payer.publicKey, blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1 }).add(...ixs);
  return t.serialize({ requireAllSignatures: false, verifySignatures: false });
};
const transfer = SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 });
const foreign = new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [], data: Buffer.alloc(0) });
const precall = new TransactionInstruction({ programId: new PublicKey(PRECALL), keys: [], data: Buffer.alloc(8) });

test("rpc proxy: transactions calling only allowed programs pass, in base64 and base58", () => {
  const raw = tx(transfer, precall);
  assert.deepEqual(checkCall({ method: "sendTransaction", params: [raw.toString("base64"), { encoding: "base64" }] }), { ok: true });
  assert.deepEqual(checkCall({ method: "simulateTransaction", params: [utils.bytes.bs58.encode(raw)] }), { ok: true });
});

test("rpc proxy: a transaction calling any other program is refused with 403", () => {
  const v = checkCall({ method: "sendTransaction", params: [tx(transfer, foreign).toString("base64"), { encoding: "base64" }] });
  assert.equal(v.ok, false);
  assert.equal(!v.ok && v.status, 403);
  const bad = checkCall({ method: "simulateTransaction", params: ["not-a-transaction", { encoding: "base64" }] });
  assert.equal(!bad.ok && bad.status, 400);
});

test("rpc proxy: method allowlist and getProgramAccounts limits", () => {
  assert.equal(checkCall({ method: "requestAirdrop", params: [] }).ok, false);
  assert.equal(checkCall({ method: "getAccountInfo", params: ["x"] }).ok, true);
  assert.equal(checkCall({ method: "getProgramAccounts", params: [SystemProgram.programId.toBase58(), { filters: [{ dataSize: 8 }] }] }).ok, false);
  assert.equal(checkCall({ method: "getProgramAccounts", params: [PRECALL, {}] }).ok, false);
  assert.equal(checkCall({ method: "getProgramAccounts", params: [PRECALL, { filters: [{ dataSize: 8 }] }] }).ok, true);
});

test("rpc proxy: per-IP token bucket refills over time", () => {
  const b = new Buckets(10, 5);
  for (let i = 0; i < 10; i++) assert.equal(b.take("1.2.3.4", 1, 0), true);
  assert.equal(b.take("1.2.3.4", 1, 0), false);
  assert.equal(b.take("5.6.7.8", 1, 0), true, "other IPs unaffected");
  assert.equal(b.take("1.2.3.4", 5, 1000), true, "5 tokens back after 1 s");
});
